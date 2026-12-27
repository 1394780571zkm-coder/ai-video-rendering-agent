$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot

node scripts/parse-metric-brief.mjs --file user-input.txt --out variables.generated.json
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

npx.cmd --yes hyperframes@0.7.52 render . `
  --variables-file variables.generated.json `
  --strict-variables `
  --quality high `
  --output renders/user-data-report.mp4 `
  --skill motion-graphics
