# Source references

This plugin is distributed under GPL-3.0. It implements NetEase Cloud Music's
request protocol and adapts its responses to the YesPlayMusic plugin protocol.

- YesPlayMusic v0.4.11, GPL-3.0, qier222 and contributors:
  https://github.com/qier222/YesPlayMusic/tree/v0.4.11
  Reference for legacy source features and public API routes.
- YesPlayMusic v3.0.0, GPL-3.0, qier222 and contributors:
  https://github.com/qier222/YesPlayMusic/tree/v3.0.0
  Reference for plugin protocol, host API and data models.
  The development QuickJS harness builds the engine from this tag in a temporary
  directory. It does not redistribute the upstream engine in the plugin ZIP.
- NeteaseCloudMusicApiEnhanced, MIT, MoeFurina and contributors:
  https://github.com/NeteaseCloudMusicApiEnhanced/api-enhanced
  Reference for endpoint paths, EAPI framing and optional server route contracts.
  No Node.js API implementation or third-party runtime is bundled in the plugin.

This is an unofficial plugin. NetEase Cloud Music and YesPlayMusic names belong
to their respective owners. No affiliation is implied.
