import { ConditionalCheckFailedException, DynamoDBClient, TransactionCanceledException, TransactionConflictException } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import type { MapName } from "../engine/maps.ts";
import type { Action, GameState } from "../engine/state.ts";
import type { Report } from "../match/report.ts";
import type { Setup } from "../match/session.ts";

/** Everything the server knows about a match. Never sent anywhere as a whole: replies are built field by field. */
export interface Session {
  id: string;
  setup: Setup;
  /** Hex. The match's secret; all its randomness follows from it. */
  key: string;
  /** Hex SHA-256 of the player's token. */
  tokenHash: string;
  status: "active" | "finished";
  /** Number of human actions taken. */
  rev: number;
  actions: Action[];
  state: GameState;
  report: Report | null;
  /** Whether replaying the finished match gave the same end. Null while it is running. */
  verified: boolean | null;
  createdAt: string;
  updatedAt: string;
  /** Epoch seconds. */
  expires: number;
}

export interface RecentMatch { map: MapName; outcome: string; cause: "hq" | "starved" | null; rounds: number; hqsDestroyed: number; at: string }
export const TOTALS = ["matches", "victory", "defeat", "stalemate", "starved", "hqLost", "rounds", "hqsDestroyed", "robotsDestroyed", "robotsBuilt", "factoriesBuilt", "recycled", "technologies", "fuelExtracted", "scrapExtracted"] as const;
export type Totals = Record<(typeof TOTALS)[number], number>;

export interface Store {
  create(s: Session): Promise<void>;
  load(id: string): Promise<Session | null>;
  /** Saves the next revision. False when another request was first or is busy with the same item. Then nothing was written: load again. */
  save(s: Session): Promise<boolean>;
  /** Closes the session and, only if it was verified, adds its record and statistics in the same transaction. */
  finish(s: Session): Promise<boolean>;
  records(version: string): Promise<{ recent: RecentMatch[]; totals: Totals }>;
}

/** What a verified match adds to the public statistics. */
export function contribution(s: Session): { recent: RecentMatch; add: Totals } {
  const me = s.report!.seats[s.setup.seats.indexOf("human")], one = (yes: boolean) => (yes ? 1 : 0), rounds = me.out?.round ?? s.report!.rounds;
  return {
    recent: { map: s.setup.map, outcome: me.outcome, cause: me.out?.cause ?? null, rounds, hqsDestroyed: me.hqsDestroyed, at: s.updatedAt },
    add: {
      matches: 1, victory: one(me.outcome === "victory"), defeat: one(me.outcome === "defeat"), stalemate: one(me.outcome === "stalemate"),
      starved: one(me.out?.cause === "starved"), hqLost: one(me.out?.cause === "hq"), rounds, hqsDestroyed: me.hqsDestroyed, robotsDestroyed: me.robotsDestroyed,
      robotsBuilt: me.robotsBuilt, factoriesBuilt: me.factoriesBuilt, recycled: me.recycled, technologies: me.researched.length, fuelExtracted: me.fuelExtracted, scrapExtracted: me.scrapExtracted,
    },
  };
}

export function dynamoStore(TableName: string, db = DynamoDBDocumentClient.from(new DynamoDBClient({}))): Store {
  const Key = (id: string) => ({ pk: `SESSION#${id}`, sk: "SESSION" });
  const advance = (s: Session) => ({
    TableName, Key: Key(s.id),
    UpdateExpression: "SET #status = :status, rev = :rev, actions = :actions, #state = :state, report = :report, verified = :verified, updatedAt = :at, expires = :expires",
    ConditionExpression: "rev = :before AND #status = :active",
    ExpressionAttributeNames: { "#status": "status", "#state": "state" },
    ExpressionAttributeValues: {
      ":status": s.status, ":rev": s.rev, ":actions": JSON.stringify(s.actions), ":state": JSON.stringify(s.state), ":report": s.report && JSON.stringify(s.report),
      ":verified": s.verified, ":at": s.updatedAt, ":expires": s.expires, ":before": s.rev - 1, ":active": "active",
    },
  });
  const save = async (s: Session) => {
    try { await db.send(new UpdateCommand(advance(s))); return true; } catch (e) {
      if (e instanceof ConditionalCheckFailedException || e instanceof TransactionConflictException) return false;
      throw e;
    }
  };
  return {
    async create(s) {
      const { id, setup, state, actions, report, ...rest } = s;
      await db.send(new PutCommand({
        TableName, ConditionExpression: "attribute_not_exists(pk)",
        Item: { ...Key(id), id, setup: JSON.stringify(setup), state: JSON.stringify(state), actions: JSON.stringify(actions), report: report && JSON.stringify(report), ...rest },
      }));
    },
    async load(id) {
      const { Item } = await db.send(new GetCommand({ TableName, Key: Key(id), ConsistentRead: true }));
      if (!Item) return null;
      const { pk: _pk, sk: _sk, setup, state, actions, report, ...rest } = Item;
      return { ...rest, setup: JSON.parse(setup), state: JSON.parse(state), actions: JSON.parse(actions), report: report && JSON.parse(report) } as Session;
    },
    save,
    async finish(s) {
      if (!s.verified) return save(s);
      const { recent, add } = contribution(s), v = s.setup.v;
      try {
        await db.send(new TransactWriteCommand({
          TransactItems: [
            { Update: advance(s) },
            { Put: {
              TableName, ConditionExpression: "attribute_not_exists(pk)",
              // The key stays with the record so that the match can be replayed again later. It is never served.
              Item: { pk: `MATCH#${s.id}`, sk: "MATCH", kind: "session", v, setup: JSON.stringify(s.setup), key: s.key, actions: JSON.stringify(s.actions), report: JSON.stringify(s.report), at: s.updatedAt },
            } },
            { Put: { TableName, Item: { pk: `RECENT#${v}`, sk: `${s.updatedAt}#${s.id}`, ...recent } } },
            { Update: {
              TableName, Key: { pk: `STATS#${v}`, sk: "SESSIONS" },
              UpdateExpression: "ADD " + TOTALS.map((k) => `#${k} :${k}`).join(", "),
              ExpressionAttributeNames: Object.fromEntries(TOTALS.map((k) => [`#${k}`, k])),
              ExpressionAttributeValues: Object.fromEntries(TOTALS.map((k) => [`:${k}`, add[k]])),
            } },
          ],
        }));
        return true;
      } catch (e) {
        // A conflict means another transaction holds one of these items right now: this match's own closing, or the shared totals.
        if (e instanceof TransactionCanceledException && e.CancellationReasons?.some((r) => r.Code === "ConditionalCheckFailed" || r.Code === "TransactionConflict")) return false;
        throw e;
      }
    },
    async records(version) {
      const [list, stats] = await Promise.all([
        db.send(new QueryCommand({ TableName, KeyConditionExpression: "pk = :pk", ExpressionAttributeValues: { ":pk": `RECENT#${version}` }, ScanIndexForward: false, Limit: 10 })),
        db.send(new GetCommand({ TableName, Key: { pk: `STATS#${version}`, sk: "SESSIONS" } })),
      ]);
      return {
        recent: (list.Items ?? []).map(({ map, outcome, cause, rounds, hqsDestroyed, at }) => ({ map, outcome, cause, rounds, hqsDestroyed, at }) as RecentMatch),
        totals: Object.fromEntries(TOTALS.map((k) => [k, Number(stats.Item?.[k] ?? 0)])) as Totals,
      };
    },
  };
}
