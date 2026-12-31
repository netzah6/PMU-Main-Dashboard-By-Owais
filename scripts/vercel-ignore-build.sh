#!/bin/bash
# Vercel "Ignored Build Step" (owner 12/31/2026, INBOX 426): fewer failed-build emails.
# Exit 0 = skip this build, exit 1 = build.
# Skips ONLY test (preview) builds on the REAL project (owais1). Every pull
# request keeps one real check: the preview build on the second project
# (pmu-main-dashboard-by-owais). LIVE builds always run on both projects, so
# no copy is ever left on old code. Unknown project → build (safe default).
if [ "$VERCEL_ENV" = "preview" ]; then
  case "$VERCEL_URL" in pmu-main-dashboard-by-owais1-*) echo "Skip: preview build on owais1 (the PR check runs on the other project)"; exit 0 ;; esac
  if [ "$VERCEL_PROJECT_PRODUCTION_URL" = "book.pmu-care.com" ]; then echo "Skip: preview build on the real project"; exit 0; fi
fi
echo "Build (env=$VERCEL_ENV)"; exit 1
