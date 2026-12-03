# Changelog

## 1.2.0 · 2026-12-03

- 补齐 3.x 插件协议中缺失的操作：`testConnection`、`library`、`played`、`movePlaylistTrack`、`dislike`、`comments`、`postComment`、`likeComment`、`trackMenu`、`menuAction`、`nowPlaying`。
- 歌词改为 `lines`／`words` 结构并解析 YRC 逐字时间，LRC 作为回退，翻译按时间对齐。
- 播放上报拆分开始与完成两条日志，3.0 用 `played`／`scrobble` 兜底；上报范围仍限本插件曲目。
- 变更操作后按路径失效应用缓存；设置中加入「测试连接」，试连不写入登录状态。
- 修复歌手页专辑列表缺少 `id` 参数导致的 404，并补充相似歌手。
- 网页登录放开到 macOS、Windows、Linux，失败时提示改用扫码。
- 个人页增加关注／粉丝、最常听歌手与歌曲；专辑补充类型与收藏日期。
- 音乐云盘翻页改到筛选行；私人 FM 支持不喜欢并按 `seed` 去重。
- 新增 `package.json`、17 个 Node 测试、真实接口冒烟与打包脚本。
- 安装包与解压后的文件夹改名为 `ypm-netease-plugin`；安装时在应用里选择文件夹即可，不需要手动复制到插件目录。
- 新增 Release 工作流：在 GitHub 发布 Release 时自动测试、打包并上传 ZIP。

- Fill in the missing 3.x operations: `testConnection`, `library`, `played`,
  `movePlaylistTrack`, `dislike`, `comments`, `postComment`, `likeComment`,
  `trackMenu`, `menuAction`, `nowPlaying`.
- Lyrics now return `lines`/`words` with YRC karaoke timings, LRC fallback and
  time-aligned translations.
- Split play reporting into start and play logs, with `played`/`scrobble`
  fallbacks on 3.0; still limited to this plugin's tracks.
- Invalidate the app cache after edits, and add a non-persisting Test Connection.
- Fix the artist album request that omitted `id` and returned 404; add similar
  artists.
- Enable web sign-in on macOS, Windows and Linux, with a QR fallback message.
- Profile gains follows/followers and most-played artists and tracks; albums
  gain their release kind and saved date.
- Move cloud paging into the filter row; personal FM skips disliked tracks and
  honours `seed`.
- Add `package.json`, 17 Node tests, a live smoke check and a packaging script.
- Rename the archive and its folder to `ypm-netease-plugin`; pick the folder in
  the app instead of copying it into the plugin directory by hand.
- Add a release workflow that tests, packs and uploads the ZIP when a GitHub
  release is published.

## 1.1.0 · 2026-11-27

- 发现页独立于首页，提供热门歌单、新碟和排行榜概览。
- 加入网易云歌单完整分类、热门／精品切换、新碟地区筛选与分页。
- 翻页通过 3.0 实际显示的筛选控件完成；保留 1.0.x 歌单页面链接兼容性。
- 部分发现接口失败时保留其他内容，类别目录失败时保留常用分类。
- 新增发现页回归测试、真实接口检查和原生 QuickJS 检查。

- Separate discovery from personal home recommendations, with popular playlists,
  new albums and chart previews.
- Add full playlist categories, popular/premium playlists, album region filters
  and pagination through controls rendered by YesPlayMusic 3.0. Premium playlists
  use the server's timestamp cursor instead of offset pagination.
- Preserve older playlist links and handle partial discovery service failures.
- Extend regression, live API and native QuickJS checks.

## 1.0.1 · 2026-11-25

- 修复音乐库收藏专辑的对象转数组错误，并验证空列表及多页收藏专辑。
- Fix the saved album library's Map-to-List error; cover empty lists and pagination.

## 1.0.0 · 2026-11-25

- 首个版本：网易云直连、搜索、扫码登录、个人曲库、歌单、推荐、播放和歌词。
- Initial version: direct NetEase access, search, QR sign-in, personal library,
  playlists, recommendations, playback and lyrics.
