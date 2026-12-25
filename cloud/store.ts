import { DynamoDBClient, TransactionCanceledException } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, QueryCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import type { Outcome, Verified } from "../match/replay.ts";

export interface BoardRow { callsign: string; map: string; outcome: Outcome; score: number; rounds: number; hqs: number; at: string }
export interface Totals { matches: number; victories: number; defeats: number; stalemates: number; starved: number }
export interface MatchRecord { id: string; v: string; callsign: string; map: string; summary: Verified; replay: string; at: string }

export interface Store {
  /** Stores a verified match once. Returns false when it was already there. */
  save(record: MatchRecord): Promise<boolean>;
  records(version: string): Promise<{ board: BoardRow[]; totals: Totals }>;
}

const PLURAL: Record<Outcome, keyof Totals> = { victory: "victories", defeat: "defeats", stalemate: "stalemates" };

export function dynamoStore(table: string, db = DynamoDBDocumentClient.from(new DynamoDBClient({}))): Store {
  return {
    async save(r) {
      const { outcome, score, rounds, hqs, cause } = r.summary;
      const row: BoardRow = { callsign: r.callsign, map: r.map, outcome, score, rounds, hqs, at: r.at };
      try {
        await db.send(new TransactWriteCommand({
          TransactItems: [
            { Put: { TableName: table, Item: { pk: `MATCH#${r.id}`, sk: "MATCH", ...r }, ConditionExpression: "attribute_not_exists(pk)" } },
            { Put: { TableName: table, Item: { pk: `BOARD#${r.v}`, sk: `${String(score).padStart(6, "0")}#${r.id}`, ...row } } },
            { Update: {
              TableName: table, Key: { pk: `STATS#${r.v}`, sk: "STATS" },
              UpdateExpression: "ADD matches :one, #outcome :one, starved :starved",
              ExpressionAttributeNames: { "#outcome": PLURAL[outcome] },
              ExpressionAttributeValues: { ":one": 1, ":starved": cause === "starved" ? 1 : 0 },
            } },
          ],
        }));
        return true;
      } catch (e) {
        if (e instanceof TransactionCanceledException && e.CancellationReasons?.[0]?.Code === "ConditionalCheckFailed") return false;
        throw e;
      }
    },
    async records(version) {
      const [board, stats] = await Promise.all([
        db.send(new QueryCommand({ TableName: table, KeyConditionExpression: "pk = :pk", ExpressionAttributeValues: { ":pk": `BOARD#${version}` }, ScanIndexForward: false, Limit: 15 })),
        db.send(new GetCommand({ TableName: table, Key: { pk: `STATS#${version}`, sk: "STATS" } })),
      ]);
      const rows = (board.Items ?? []).map(({ callsign, map, outcome, score, rounds, hqs, at }) => ({ callsign, map, outcome, score, rounds, hqs, at }) as BoardRow);
      const t = stats.Item ?? {}, n = (k: keyof Totals) => Number(t[k] ?? 0);
      return { board: rows, totals: { matches: n("matches"), victories: n("victories"), defeats: n("defeats"), stalemates: n("stalemates"), starved: n("starved") } };
    },
  };
}
