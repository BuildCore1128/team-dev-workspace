$ErrorActionPreference = 'Stop'
$shops = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'ramen-shops.json') -Raw -Encoding UTF8 |
    ConvertFrom-Json

Write-Host 'デモ表示（評点・評価件数はサンプル値）'
$shops |
    Sort-Object -Property demoRating, demoRatingCount -Descending |
    Format-List -Property @{Label = '店舗名'; Expression = { $_.name }},
        @{Label = '住所'; Expression = { $_.address }},
        @{Label = '評点'; Expression = { $_.demoRating }},
        @{Label = '評価件数'; Expression = { $_.demoRatingCount }},
        @{Label = '公式ページ'; Expression = { $_.officialUrl }}
