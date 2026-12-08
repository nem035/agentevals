#!/usr/bin/env bash
# Builds agentevals.dev: the hand-written explainer in site/ as the home page, and the
# README rendered the way GitHub renders it at /docs/. The README is the only copy of the
# docs; this script just wraps it.
# Usage: scripts/build-site.sh [out-dir]   (needs `gh`, logged in or with GH_TOKEN set)
set -euo pipefail

cd "$(dirname "$0")/.."
out="${1:-_site}"
repo="${GITHUB_REPOSITORY:-nem035/agentevals}"
# Escaped, since it goes inside an HTML attribute.
description="$(node -p "require('./package.json').description.replace(/&/g,'&amp;').replace(/\"/g,'&quot;').replace(/</g,'&lt;')")"

# GitHub's own renderer, so the page matches the README on github.com.
body="$(gh api markdown -F text=@README.md -f mode=gfm -f context="$repo")"

# The docs page has no repo files beside it, so relative links (like `examples` or `/LICENSE`) point into the
# repo on GitHub and relative images load from the raw file. Known gap: GitHub's API returns
# headings without ids, so a `[x](#section)` link would not jump; the README has none today.
body="$(printf '%s' "$body" | sed -E \
  -e "s|href=\"/?([^\"#:/][^\":]*)\"|href=\"https://github.com/$repo/blob/main/\1\"|g" \
  -e "s|src=\"(\./)?([^\"#:/][^\":]*)\"|src=\"https://raw.githubusercontent.com/$repo/main/\2\"|g")"

mkdir -p "$out/docs"
cp -R site/. "$out/"
cat > "$out/docs/index.html" <<HTML
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>agentevals docs</title>
<meta name="description" content="$description">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/github-markdown-css@5.9.0/github-markdown.min.css">
<style>
  body { margin: 0; background: #fff; }
  @media (prefers-color-scheme: dark) { body { background: #0d1117; } }
  .markdown-body { box-sizing: border-box; max-width: 900px; margin: 0 auto; padding: 45px; }
  @media (max-width: 767px) { .markdown-body { padding: 16px; } }
</style>
</head>
<body>
<article class="markdown-body">
$body
<p><a href="/">What agentevals is for</a> · <a href="https://github.com/$repo">Source on GitHub</a></p>
</article>
</body>
</html>
HTML
echo "Built $out/index.html and $out/docs/index.html"
