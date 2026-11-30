# Download measurements

| Counter               | Definition                                                                                                                                                                                              |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DMG and EXE downloads | Sum of GitHub `download_count` for `.dmg` and `.exe` assets in every published stable release, with pagination. Excludes ZIPs, YAML, blockmaps, drafts and prereleases. Repeated downloads still count. |

The counter does not measure unique people or installations: repeated downloads count again, and a download is not an install. The browser has no active-install counter; the opt-in `usageCounting` heartbeat was removed.

## Site service

The implementation is in the `YSamed/yalqenweb` repository:

- `GET /api/downloads` exposes the DMG and EXE total and Shields endpoint metadata, cached for one minute. It paginates GitHub releases instead of silently limiting the count to the first page.

Missing GitHub credentials or API failures must not become zero counts. The site's `/api/usage` endpoint no longer receives reports from the browser and can be retired in `yalqenweb`.

## README release badge

The site's download redirect counts distinct IP and user-agent combinations (see [unique-downloads-spec.md](decisions/unique-downloads-spec.md)). The README badge preserves a fixed historical baseline of **103** downloads and adds `uniqueDownloads` to it. It is labelled "downloads", because the historical baseline was not deduplicated. For example, 0 new unique downloads displays 103; 5 displays 108. The API continues to expose the actual unique counter separately, without adding the historical baseline. If storage is unavailable and the endpoint omits that field, the badge falls back to the DMG and EXE total above labelled "downloads". This measures download redirects, not completed installations or distinct people; Homebrew and direct GitHub downloads bypass it. Historic GitHub downloads cannot be deduplicated retroactively.

The release badge under the README's download buttons is not served by the site. The `Release badge` workflow in this repository renders it every fifteen minutes and after each release with `.github/scripts/release-badge.mjs`, adding the historical baseline to the unique counter from `/api/downloads` and including the newest stable release that has a DMG. It deploys the light and dark SVGs to GitHub Pages.

Scheduled GitHub Actions runs can be delayed or skipped under load. GitHub may also cache README images, so the fifteen-minute schedule is not a guaranteed display deadline.
