#!/usr/bin/env bash
# Deploy Cold Circuit to ap-south-1.
#   cloud/deploy.sh stack   bundle the Lambda and deploy the CloudFormation stack
#   cloud/deploy.sh site    build the web app, upload it, refresh index.html
#   cloud/deploy.sh all     both
set -euo pipefail
REGION=ap-south-1 STACK="${STACK:-cold-circuit}"
cd "$(dirname "$0")/.."
step="${1:-all}"
out() { aws cloudformation describe-stacks --region "$REGION" --stack-name "$STACK" --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text; }

if [[ "$step" == stack || "$step" == all ]]; then
  npx esbuild cloud/handler.ts --bundle --platform=node --target=node24 --format=cjs --minify --outfile=build/lambda/index.js --log-level=warning
  # Plain CloudFormation, sent inline. On 2026-12-25 this account rejected templates read from S3 ("S3 error: Access
  # Denied") and the SAM transform ("security token included in the request is invalid"); neither is needed here.
  artifacts="$(aws cloudformation describe-stacks --region "$REGION" --stack-name aws-sam-cli-managed-default \
    --query "Stacks[0].Outputs[?OutputKey=='SourceBucket'].OutputValue" --output text)"
  aws cloudformation package --region "$REGION" --template-file cloud/template.yaml --s3-bucket "$artifacts" --s3-prefix "$STACK" \
    --output-template-file build/packaged.yaml >/dev/null
  aws cloudformation deploy --region "$REGION" --template-file build/packaged.yaml --stack-name "$STACK" \
    --capabilities CAPABILITY_IAM --no-fail-on-empty-changeset
fi
if [[ "$step" == site || "$step" == all ]]; then
  npm run build --silent
  bucket="$(out SiteBucketName)"
  # Hashed assets never change; everything else revalidates.
  aws s3 sync web/dist/assets "s3://$bucket/assets" --cache-control "public,max-age=31536000,immutable" --only-show-errors
  aws s3 sync web/dist "s3://$bucket" --exclude "assets/*" --cache-control "no-cache" --only-show-errors
  aws cloudfront create-invalidation --distribution-id "$(out DistributionId)" --paths "/" "/index.html" --query Invalidation.Status --output text
  echo "Site: $(out Url)"
fi
