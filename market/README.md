# Plugin market index

`index.json` is a format-1 DSH plugin market index for this bundle. It is not
part of the npm package; host it in a public repository or at any HTTPS URL.

## Publish the index

1. Publish the npm package first, then replace `publishTimestamp` in
   `index.json` with the real npm publish time in Unix seconds.
2. Replace the repository path if the package or index moves.
3. Commit `index.json` + `icon.svg` to the repository.
4. Users enable the optional Discover bundle
   (`@deepseek-ai/dsh-experimental-plugin-market-bundle`), open
   **Plugins → Discover**, and add one of:
   - `git+https://github.com/<you>/<repo>.git` (reads `index.json` at the root)
   - `https://raw.githubusercontent.com/<you>/<repo>/main/market/index.json`
   - for a non-root file: `git+https://github.com/<you>/<repo>.git?path=market%2Findex.json`

## Validate

The Host validates the document with
`@deepseek-ai/dsh-plugin-market-index` when Discover reads it. The two common
mistakes are a `versions[].version` that does not exist on npm and a
`publishTimestamp` that is not Unix seconds.

If the package name changes, update `plugins[].name` here together with
`package.json`, `cordis.patch.yml`, and the `client.js` module id.
