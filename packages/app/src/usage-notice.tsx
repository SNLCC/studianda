/**
 * 应用内《使用须知与隐私说明》（精简版）。
 *
 * 完整版见仓库 `docs/USAGE-NOTICE.md`：这里只保留用户在应用内需要立刻知道的事实
 * （本地工具定位、数据存放与保留、第三方 Zotero/WebDAV 连接、风险提示、未成年人、
 * 责任边界、版本）。改动内容时同步更新 `USAGE_NOTICE_VERSION`：已读记录按版本
 * 保存，旧版本会在设置页提示「有新版本」；欢迎引导页要求先读当前版本并勾选确认后才能开始使用。
 */
import { useEffect, useRef, useState, type JSX } from 'react';
import { USAGE_NOTICE_DOC_URL, openExternalLink } from './external-links.js';
import type { RuntimeAdapter } from './runtime.js';

/** 须知版本：与 docs/USAGE-NOTICE.md 的「文档版本」保持一致。 */
export const USAGE_NOTICE_VERSION = 'v2.26';
/** 生效日期：与 docs/USAGE-NOTICE.md 保持一致。 */
export const USAGE_NOTICE_EFFECTIVE_DATE = '2026-12-22';
/** 适用的应用版本。 */
export const USAGE_NOTICE_APPLICABLE_VERSION = '勘读 Studianda 0.1.x';

/** 已读版本（localStorage）：只记版本号，不阻塞使用，也不上传。 */
export const USAGE_NOTICE_STORAGE_KEY = 'studianda.usageNotice.readVersion';
/** 年龄确认（localStorage）：只记确认结果，不做身份核验。 */
export const AGE_CONFIRM_STORAGE_KEY = 'studianda.age.confirmed';
/** 已勾选「已查看使用须知」的版本（localStorage）：只记本机确认，不上传。 */
export const USAGE_NOTICE_ACK_STORAGE_KEY = 'studianda.usageNotice.ackVersion';

/** 首启一屏简明告知：不要求先打开全文，只说明开始使用前必须知道的事实。 */
export const USAGE_NOTICE_FIRST_RUN_POINTS: readonly string[] = [
  '本地优先：文献、批注、笔记与备份只保存在你选定的本机资料目录；资料与备份未加密，请自行保护。',
  '模型服务需你在「设置 → 模型服务」自行配置服务商与 API Key，按用途分配后才会把相应内容发给所选服务商；不配置也能离线使用阅读、批注、笔记与检索。',
  '只导入你拥有合法权利或已获授权的资料；AI 生成内容可能出错，请回到原文核对，并遵守科研诚信与所在地区与机构的要求。',
  'AI 生成内容会带「AI 生成」等显式标识；含 AI 内容的导出会写入项目自定义格式的 AIGC 元数据（字段语义为自定义）。不得恶意删除、篡改、伪造或隐匿已有标识，也不得为他人这样做提供工具或服务。',
  '完整版可随时在「设置 → 关于与更新 → 使用须知与隐私说明」或随应用的 docs/USAGE-NOTICE.md 查看。'
];

/** 使用须知的一节：标题 + 正文段落 + 要点列表。 */
export interface UsageNoticeTable {
  headers: string[];
  rows: string[][];
}
export interface UsageNoticeSection {
  title: string;
  paragraphs: string[];
  bullets: string[];
  /** 应用内精简版中的紧凑表格（三方角色、逐功能数据流向）。 */
  table?: UsageNoticeTable;
}
/** 精简版正文：按与 docs 一致的口径压缩，避免在应用内塞入整份文档。 */
export const USAGE_NOTICE_SECTIONS: UsageNoticeSection[] = [
  {
    title: '1. 当前定位：本地优先的文献阅读工具',
    paragraphs: [
      '勘读（Studianda）是在你本机运行的本地优先学术阅读工具，负责导入文献、阅读与组织。'
    ],
    bullets: [
      '应用没有账号体系、没有云同步、没有遥测或崩溃上报；文献、批注、笔记、投稿记录与备份只写在你选定的资料目录。',
      '模型服务是可选功能：只有你在「设置 → 模型服务」配置服务商与模型、并为对话/翻译/图片识别等功能分配模型后，相应内容才会发给相应服务；不配置就不联网。联网搜索同样是可选项：需要你在「设置 → 联网搜索」配置搜索服务并启用，只有问题与检索词会发给该服务；不启用就不联网。抓取网页时会拒绝本机/内网地址。',
      '内置助手（PI）的每个会话在用户数据目录下有独立工作区（草稿文件）与会话附件；研究助手侧栏可查看/删除当前工作区文件，删除会话时会一并删除该会话的工作区文件与会话附件。',
      '助手把模板/样式导入 Word 排版库或引用样式库时，来源文件会保存在会话工作区的 imports/ 里（可随时删除）；删除会话只删来源文件，已导入的模板/样式仍留在库中，界面会提示数量，需要时请在 Word 的排版库/引用样式库里删除。',
      '内置助手的对话历史（消息正文、引用与图片引用）会写入资料目录数据库，用于本地恢复会话与跨会话记忆：助手可以检索你过去的讨论并按来源标注。删除会话会一并删除它的历史，「清空全部本地数据」会删除全部会话历史。',
      'Word 排版待执行队列的最终结果（套用成功 / 失败 / 跳过 / 取消 / 过期）也会写进发起任务的助手会话历史，方便下次查证「上次排版是否成功」。',
      '内置助手后台长任务的任务记录写在资料目录数据库，由独立的内置助手进程执行，离开页面不中断；后台可能读取与写工作区草稿，未开启权限时写入/整理仍需你在对话里确认。后台任务会持续调用模型；关闭应用会中断任务，可稍后续跑。',
      '扫描版 PDF/图片附件可以让助手在本机按页做 OCR（tesseract.js，离线）：需先在设置里下载本机识别语言包。',
      '内置助手（PI）可读写自己的工作区文件（列目录 / 读 / 检索 / 写草稿），文件内容会作为工具结果发给你配置的对话模型；你附带的文本/PDF 附件可被助手读全文，图片会随消息发给你配置的对话模型（仅所选模型支持图片时）。',
      'OCR 可使用开源 tesseract.js 本机识别引擎（离线、非生成式），语言训练数据不随包分发、按需下载；也可在设置里选择 MinerU 外部解析（上传单页 PDF 到 mineru.net）、模型视觉识别（把页面图像发给你配置的视觉模型），或 DeepSeek OCR（把页面渲染图发到你已配置的 DeepSeek 服务，复用「模型服务」里的 DeepSeek API Key，不需要另填密钥）。研究助手/阅读伙伴读取扫描页时会使用相应服务。',
      '请勿将本工具用于对外提供咨询、内容生成或其他在线服务；如违反，使用者自行承担相应责任。'
    ]
  },
  {
    title: '2. 三方角色、密钥与数据存放',
    paragraphs: [
      '四方角色如下。勘读是本地客户端，不内置模型或密钥，模型服务为可选功能，由你自行配置；应用不运营面向公众的生成式人工智能服务。'
    ],
    table: {
      headers: ['角色', '是谁', '承担什么'],
      rows: [
        ['工具提供方', '勘读 Studianda 项目', '提供本地软件'],
        ['外部服务提供方', 'Zotero 官方服务、你填写的 WebDAV、搜索或更新地址', '按你与其之间的协议处理连接信息与请求'],
        ['模型服务提供方（可选）', '你在「设置 → 模型服务」配置的服务商', '翻译/对话接收文字与提示词；图片识别/DeepSeek OCR 接收页面渲染图或 PDF 分片等'],
        ['使用者', '你', '遵守第三方条款，对导入、保存、导出、传播的内容与合法使用负责']
      ]
    },
    bullets: [
      '密钥：Zotero 密钥、WebDAV 账号与应用密码、MinerU API Token 及各模型服务商 API Key 经 Electron safeStorage 加密后写入独立文件 userData/secrets.json（Windows 通常为 %APPDATA%\\Studianda\\secrets.json），不写入资料目录，也不随资料备份；更换资料目录或卸载程序不会带走密钥。DeepSeek OCR 复用「模型服务」里的 DeepSeek API Key，不新增密钥输入。请勿把密钥贴在 issue、日志、截图或分享的资料目录里；如误泄露请立即到对应平台轮换。',
      '资料目录：文献 PDF 副本、数据库、批注、笔记、页面文字与备份都在这里；卸载程序不会删除资料目录。',
      '投稿台：期刊、稿件标题、阶段日期、审稿反馈、个人备注、标签与提醒设置都保存在资料目录的数据库（reader.sqlite3）中；不自动登录或抓取期刊网站。',
      '资料目录、备份与诊断包均为明文，未内置加密，请自行使用磁盘加密或系统账户隔离。',
      '删除文献会级联清理它的批注、笔记、页面文字与检索索引，但备份与回滚目录可能保留旧副本，不保证物理擦除；需要彻底删除时请退出应用后删除整个资料目录。',
      '联网搜索：应用问答历史只保留短摘录、标题与原始链接，不保存抓取正文。',
      '「设置 → 数据与维护 → 清空全部本地数据」会在二次确认后删除文献、批注、笔记、书签、检索缓存与备份，保留设置与密钥；需要彻底清除时，再退出应用后删除整个资料目录与 userData 下的本地运行日志。',
    ]
  },
  {
    title: '3. 逐功能数据流向、默认状态与第三方连接',
    paragraphs: [
      '下表列出所有会把内容发离本机的功能，以及需要特别说明的本机回环数据流；「默认状态」指全新安装、未做任何配置时的行为。'
    ],
    table: {
      headers: ['功能', '发给谁', '发送什么', '何时发送', '默认状态'],
      rows: [
        ['Zotero 与 WebDAV', '本机 Zotero（默认）、api.zotero.org（云端）或你填写的 WebDAV 地址', '连接信息、文献条目与附件请求', '你导入或同步 Zotero 时', '默认本机模式'],
        ['OCR 语言包下载', 'api.github.com（取元数据，必要时回退 raw）/ raw.githubusercontent.com', '只下载语言模型文件；请求携带所选语言代码，GitHub 可见 IP、时间与 User-Agent', '仅你在 OCR 设置点击下载语言包时', '默认未下载'],
        ['MinerU 外部解析（可选）', 'mineru.net 官方接口', '每页渲染的单页 PDF（页面图像）；在线精准解析另带 API Token', '你切换识别方式并主动触发，或经「识别请求」卡确认时', '默认本机 Tesseract，不启用'],
        ['翻译（可选）', '「模型服务 → 用途分配 → 翻译」选择的模型服务商', '已识别内容块文字、文献标题与目标语言', '你点翻译、本页/整篇翻译或单段重译时', '默认关闭；未分配模型不发送'],
        ['对话与阅读问答（可选）', '内置助手（PI）及其配置的模型服务，或「对话」用途的模型', '提示词、scope 允许的页文字与工具结果、助手读写的工作区文件、你附带并让助手读取的附件；图片仅在所选模型支持图片输入时发送', '你在问答页发送消息时', '默认关闭；未配置模型不发送'],
        ['模型视觉识别（可选）', '「整页识别/选区识别」用途的视觉模型服务商', '页面渲染 PNG 或选区裁图 PNG', '你切换为视觉识别并主动触发/框选，或经识别请求卡确认时', '默认本机 Tesseract；未分配不发送'],
        ['联网搜索（可选）', '你在「设置 → 联网搜索」选择的搜索服务（DeepSeek 或 Tavily）', '问题与检索词；若开启「允许把问题原文作为检索上下文」，还包含问题原文；不发送文献正文', '你启用后主动触发检索时', '默认未启用；不启用不发送'],
        ['DeepSeek OCR（可选）', '你在「模型服务」配置的 DeepSeek 服务（api.deepseek.com）', '整页/选区：渲染 PNG 或选区裁图；整本：从原 PDF 抽出的 PDF 分片（每片最多 100 页、80 MiB）', '你切换为 DeepSeek OCR 并主动触发，或经识别请求卡确认时', '默认本机 Tesseract；未配置不发送'],
        ['Crossref DOI 题录补全（可选）', 'api.crossref.org', '当前 DOI；请求带可识别的 User-Agent（Studianda/版本 + 项目地址）；只取题录字段', '仅你点击「按 DOI 从 Crossref 补全题录」时', '不点击不发请求'],
        ['Word 集成（可选，本机回环）', '不向第三方发送；Word 加载项 ↔ 勘读 Core 只走 127.0.0.1 回环 API（带随机令牌）', '引文、选中文本与排版设置', '你明确启用并安装宏模板后，在 Word 使用勘读选项卡时', '默认未启用、不安装'],
        ['其他 AI 应用（MCP）（可选）', '你配置的其他 AI 应用（经本机 MCP bridge 调用勘读工具）及其模型服务', '该应用调用勘读工具时，工具返回的内容与提示词由该应用按其模型服务配置发送；勘读不控制其读取范围与发送行为', '你在研究助手「MCP 配置」生成配置片段、由该应用接入并经你授权后发起工具调用时', '默认未启用；需主动配置并授权'],
        ['内置助手（PI）安装/更新（可选）', 'registry.npmjs.org 官方源；官方源网络不可用时 tarball 回退 registry.npmmirror.com（仅传输）', '只下载 PI 程序本身；版本与 sha512 只取自官方元数据，不采用镜像的版本信息', '你在问答页选择内置助手并点击安装/更新时', '默认未安装'],
        ['更新检查', 'GitHub Releases 更新元数据地址', '版本号等更新所需元数据，不含文献、笔记或批注内容', '开启后安装版启动约 10 秒后', '默认关闭']
      ]
    },
    bullets: [
      '本机服务只监听 127.0.0.1；无遥测、无账号登录、无云同步、无公开 API/SDK、无内置密钥。不配置相应可选服务时，不执行对应的外发。',
      'Zotero/WebDAV：连接信息、文献条目与附件请求会发送到本机 Zotero、api.zotero.org 或你填写的地址。',
      'MinerU 外部解析：选择 MinerU 识别方式后，扫描页会上传到 mineru.net；研究助手/阅读伙伴识别时也会发送页面图像；API Token 只保存在本机。',
      '模型服务：对话与翻译发送已识别/选中的文字与提示词；图片识别发送渲染出的整页或选区图像。API Key 经 safeStorage 加密后写入 userData/secrets.json，不写进资料目录也不随备份。DeepSeek OCR 复用这里的 DeepSeek API Key，不新增密钥。',
      'DeepSeek OCR（可选）：选择该整页识别方式，或开启「选区识别优先使用 DeepSeek OCR」后，页面渲染图/选区裁图会发送到你在「模型服务」中配置的 DeepSeek 服务（api.deepseek.com）识别。',
      '更新检查：在「设置 → 关于与更新」开启或关闭；开启后启动约 10 秒发送版本号等元数据，不含文献、笔记或批注内容。',
      'OCR 语言包下载：只有你在「设置 → PDF 与文字识别（识别方式选本机 Tesseract）→ 本机 OCR 语言包」点击下载，主进程才会先访问 api.github.com 获取官方元数据，再从 raw.githubusercontent.com 下载模型（不可达时回退 api.github.com）。GitHub 会看到你的 IP、请求时间、User-Agent 与所选语言代码；不上传文献、页面图像或笔记。模型下载到本机资料目录的 ocr-tessdata/，首次 OCR 后引擎还可能在该目录下另写一份缓存；它不随安装包分发。',
      '内置助手（PI）安装/更新：版本与 sha512 只取自 npm 官方源，只下载 PI 程序本身，不上传文献、笔记或问答；官方源网络不可用时 tarball 回退 npmmirror 镜像（仍按官方 sha512 校验）；官方源连元数据都取不到时只能安装固定版本，用内置 sha512 校验，不采用镜像提供的版本信息，已安装版本不会被降级。',
            'Crossref DOI 题录补全：仅你点击「按 DOI 从 Crossref 补全题录」时向 api.crossref.org 发送 DOI；请求带可识别的 User-Agent（Studianda/版本 + 项目地址）。只接收题录字段，不取摘要／全文，成功结果在内存短时缓存，429/5xx 会退避重试。',
      'Word 集成（可选，本机宏模板，实验性）：在「设置 → Word 集成」阅读说明并明确点击启用后，会将启用宏的 Studianda.dotm 安装到 Word STARTUP 目录，并在之后启动应用时同步更新。加载项仅通过带随机令牌、监听 127.0.0.1 的本机回环接口与勘读交换数据，不自行向外部发送文档；可在同一处停用并移除。旧版自动安装的模板不会在本版本自动更新。',
      '其他 AI 应用（MCP）：只有你生成配置片段、由该应用接入并经你授权后，该应用才能通过本机 MCP bridge 调用勘读工具；其读取范围与随后把内容发往哪个模型由该应用及其配置决定，不属于勘读的外发行为。',
    ]
  },
  {
    title: '4. 风险提示',
    paragraphs: [],
    bullets: [
      '本机 OCR 与机器翻译都可能出错或遗漏；译文由第三方模型生成；请回原文核对。',
      '未加密、备份残留、第三方服务中断或变更等风险，需要你自行评估并采取保护措施。',
      '数据出境：使用境外 Zotero、WebDAV、模型或搜索服务时，相应请求会连接境外服务器；OCR 语言包下载与更新检查也会连接 GitHub 等境外服务器，可能暴露 IP、请求时间、User-Agent 与所选语言代码。是否满足所在机构或地区的数据出境要求由你自行判断。',
      '安装包未做代码签名：Windows 可能提示「未知发布者」，请核对发布页校验值并谨慎决定是否运行。自动更新检查默认关闭，可在「设置 → 关于与更新」开启。',
      '请只导入你拥有合法权利或已获授权的资料，并对导入、保存、导出和传播的内容负责。',
    ]
  },
  {
    title: '5. 适用人群与未成年人',
    paragraphs: [],
    bullets: [
      '面向具备独立判断能力的研究者、教师、学生与写作者；不向未成年人提供服务，不设面向未成年人的功能或监护人模式。',
      '首次启动会在一屏内提供简要说明，并提供当前版本《使用须知与隐私说明》的查看入口；你确认已理解这些要点与须知，并确认「已年满 18 周岁，并知悉本工具不面向未成年人」后即可开始使用（不要求先打开全文；完整版可随时在设置中常驻查阅）。未满 18 周岁请勿使用。',
    ]
  },
  {
    title: '6. 使用限制与责任边界',
    paragraphs: [],
    bullets: [
      '请勿利用本工具从事违法活动、规避监管、伪造证据或侵犯他人合法权益；发现导入内容违法或侵权时，请停止使用并自行删除。',
      '你对自己导入、保存、导出和传播的内容负责。软件按「现状」提供，法律强制规定不得排除或限制的责任不受影响，除此之外责任限制以 LICENSE 为准。',
      '本工具是本地客户端，少量内置本地规则与可选复核只是尽力而为的辅助（见第 7 节），不能替代模型服务商或任何在线服务的内容审核、处置与报告义务；内容是否适合使用由你结合所在机构与当地要求判断。',
    ]
  },
  {
    title: '7. AI 生成内容标识、样式、管理要求与内容安全',
    paragraphs: [
      '以下处理不表示勘读是生成式 AI 服务提供者。完整版说明见 §10。'
    ],
    bullets: [
      '标识管理底线（适用于任何使用者）：不得恶意删除、篡改、伪造、隐匿已有的内容标识，也不得为他人实施上述行为提供工具或服务。勘读不提供去标识入口；已有第三方文件级 AIGC 标识原样保留，不覆盖、不追加第二份；纯用户内容不写 AIGC 元数据。',
      '显式标识与复制：对话区每条回答（含流式生成中）显示「AI 生成」；机器译文标注「机器译文（AI 生成）」；AI 写入的笔记/批注显示「AI 生成」徽标。复制回答或选中的 AI 内容时，剪贴板文本末尾附带「本内容可能含有 AI 生成内容，请核实后使用」；用户自己写的内容不追加。',
      '导出与 AIGC 字段语义：含 AI 内容的 HTML 导出页头/文末有声明、AI 条目带「（AI 生成）」；带批注 PDF 在 AI 批注正文写「【AI 生成】」、在含 AI 批注的页角加「AI」角标，并在 HTML <meta name="AIGC"> 或 PDF Info AIGC 写项目自定义格式的 JSON（每个文件只写一份）。字段语义为项目自定义：ContentProducer/ContentPropagator 是本地导出工具 Studianda，ProduceID/PropagateID 是本次导出记录编号（每次导出重新生成，不是内容级唯一编号或上游生成任务编号），不构成官方认定；已有的第三方 AIGC 标识原样保留、不覆盖不追加。',
      '自定义披露分层：纯用户内容不写 AIGC 元数据，HTML 仍写 AI-Content-Disclosure（Level:"possible"、Checked:"container-metadata-only"）。含 AI 内容同时写自定义 AI-Content-Disclosure（Level:"ai-generated"、Checked:"app-origin-records"），用「属于 / 可能 / 疑似（suspected 预留，当前不自动写入）」三档区分；这是项目自定义字段，不替代任何强制性要求。',
      '原生稿件导出的 DOCX 不写 AI 标识或 AIGC 元数据；若本稿 AI 使用账本有有效记录，导出结果会提醒你同时导出并提交「AI 使用声明」（提醒不写入 DOCX）。',
      '图片来源标识（笔记/批注）：上传的图片只读检查容器元数据（C2PA、IPTC/XMP、EXIF、AIGC 字段等），不改写、不重编码原图。带 AI 标识时，编辑器会提示，在笔记/批注条目显示「含 AI 图片」，并在图片显示层于边角叠加「含 AI 图片」角标（仅 DOM 渲染层，不写入原图或元数据；字号 max(11px, 6cqw)，显示宽度不小于最短边，故不低于最短边 5%）；导出 HTML 的内联图片同样只在 HTML 渲染层叠加。检测不解码像素，不识别可见水印、像素级隐写或 OCR 文字，未检测到不代表图片不是 AI 生成。设置 → 数据与维护 → 笔记图片有常驻只读说明。检测快照只保存在 note_assets.ai_source；不提供人工覆盖、隐藏或恢复标识的入口，不改写识别结果、原图或已导出文件。',
      '缩略图语义（严格区分三种）：① 对笔记/批注中导入的图片，应用不生成压缩预览或缩略图文件；界面显示、点击打开与导出均直接使用原图字节。② PDF 页导航缩略图是应用在本机把 PDF 页面渲染成的临时导航图（不含批注层，不写入原文件、不外发、不随导出），不是导入图片的预览，也不继承笔记图片的来源角标；页内 AI 标识以主阅读视图和导出后的文件为准。③ 会话附件缩略图是把会话附件原图字节交给浏览器缩放显示，不产生新图片文件；入库后同样只读检测容器元数据，并在缩略图边角叠加「含 AI 图片」角标，原图字节不变。其来源快照记在会话附件索引 aiSource 字段，旧附件在下次读取时补检测；不改写原图或元数据。',
      '粘贴 AI 内容为笔记/批注：从回答复制并粘贴时，编辑器会去掉复制声明并自动勾选「含 AI 生成内容」；也可手动勾选补标；编辑已有条目时可以补标，但已标记的 AI 标识不可取消（如内容已完全重写，请新建一条普通笔记/批注）。',
      '撤销与删除：AI 写入的笔记/批注可以删除，AI 发起的整理类改动可在变更集里撤销；撤销和删除只作用于本地数据，不会把 AI 条目改成用户条目，也不会改变已导出的 HTML/带批注 PDF 副本或已复制到别处的内容中的标识。',
      '内容安全（内置助手 PI 对话、机器译文与 AI 写入的笔记/批注，始终开启本机校验）：先由本机规则扫描生成内容，仅匹配少量「明确违法的制作/获取方法、教程」类文本，不是完整内容审核。对话流式输出命中时立即停止生成并清空该段；机器译文命中时整批不保存；AI 写入笔记/批注命中时先不写入。命中后进入复核：已绑定「安全审核」模型（需自行配置的模型端点，应用不内置；如本地部署的 Qwen3Guard/ShieldLM）时，服务商 moderation 接口与安全审核模型同时执行：任一路判违规即拦截；两路均未判违规且至少一路判安全时才恢复（译文则可保存、AI 写入的笔记/批注则可写入）；两路都不可用时保守拦截。未绑定时先调 moderation，不可用再用业务模型（对话/翻译所用模型）做语义复核，均不可用则保守拦截。另外，凡使用 DeepSeek 端点发起的模型请求（对话、翻译、视觉识别、内部计算等，DeepSeek OCR 接口除外），应用都会自动带 safety_check: high，由服务商在生成阶段做内容安全审核，不依赖本机规则是否命中；其拒答（content_filter/refusal）按内容安全拦截处理。AI 代写笔记/批注同样在写入前先做本机规则扫描；命中后走与对话相同的复核：只有复核判安全才写入，判违规或不可用则拒绝写入。结构识别、OCR、写作推断等其他模型用途不在本拦截范围。拦截记录只留在本机（最多 500 条、保留 180 天，可随本地数据清理删除）。它不是完整内容审核，不能替代模型服务提供者的审核、处置与报告义务。'
    ]
  },
  {
    title: '8. 版本与变更',
    paragraphs: [],
    bullets: [
      `当前文档版本 ${USAGE_NOTICE_VERSION}，生效日期 ${USAGE_NOTICE_EFFECTIVE_DATE}，适用应用版本 ${USAGE_NOTICE_APPLICABLE_VERSION}。`,
      '完整版见仓库 docs/USAGE-NOTICE.md；历史版本变更见仓库提交记录。',
    ]
  }
];

/** 读取已读的须知版本；本地存储不可用时当作未读（不抛出、不阻塞）。 */
export function readUsageNoticeVersion(): string {
  try {
    return window.localStorage.getItem(USAGE_NOTICE_STORAGE_KEY)?.trim() ?? '';
  } catch {
    return '';
  }
}

/** 当前版本是否已读：设置页据此显示「已阅读」/「有更新」。 */
export function hasReadCurrentUsageNotice(): boolean {
  return readUsageNoticeVersion() === USAGE_NOTICE_VERSION;
}

/** 记录当前版本已读；只写本机 localStorage，不联网。 */
export function markUsageNoticeRead(): void {
  try {
    window.localStorage.setItem(USAGE_NOTICE_STORAGE_KEY, USAGE_NOTICE_VERSION);
  } catch {
    // 存储不可用时只在本次会话生效，不影响使用。
  }
}

/** 读取「已勾选已查看须知」的版本；本地存储不可用时当作未确认。 */
export function readUsageNoticeAckVersion(): string {
  try {
    return window.localStorage.getItem(USAGE_NOTICE_ACK_STORAGE_KEY)?.trim() ?? '';
  } catch {
    return '';
  }
}

/** 欢迎页据此要求「先阅读当前版本 + 勾选确认」后才能开始使用。 */
export function hasAcknowledgedCurrentUsageNotice(): boolean {
  return readUsageNoticeAckVersion() === USAGE_NOTICE_VERSION;
}

/** 记录/撤销「已查看使用须知」确认；只写本机 localStorage，不联网。 */
export function setUsageNoticeAcknowledged(acknowledged: boolean): void {
  try {
    if (acknowledged) {
      window.localStorage.setItem(USAGE_NOTICE_ACK_STORAGE_KEY, USAGE_NOTICE_VERSION);
    } else {
      window.localStorage.removeItem(USAGE_NOTICE_ACK_STORAGE_KEY);
    }
  } catch {
    // 存储不可用时只在本次会话生效。
  }
}

/** 是否已确认年龄条款。 */
export function readAgeConfirmed(): boolean {
  try {
    return window.localStorage.getItem(AGE_CONFIRM_STORAGE_KEY) === 'yes';
  } catch {
    return false;
  }
}

/** 记录年龄确认（只在本机保存确认结果，不做身份核验）。 */
export function markAgeConfirmed(): void {
  try {
    window.localStorage.setItem(AGE_CONFIRM_STORAGE_KEY, 'yes');
  } catch {
    // 存储不可用时只在本次会话生效。
  }
}

/**
 * 使用须知弹窗：设置页与欢迎引导页共用。
 *
 * - 关闭时记录已读版本（不强制阻断，未读也能继续使用）；
 * - Esc / 点击遮罩关闭；焦点管理交给全局 `useDialogFocusTrap`（aria-modal）；
 * - 反馈/完整版链接复用壳的 openExternal，不新增 IPC。
 */
export function UsageNoticeDialog({
  adapter,
  onClose
}: {
  adapter: Pick<RuntimeAdapter, 'openExternal' | 'openUsageNotice'>;
  onClose(): void;
}): JSX.Element {
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const [linkError, setLinkError] = useState('');

  useEffect(() => {
    closeButtonRef.current?.focus();
  }, []);

  const close = (): void => {
    markUsageNoticeRead();
    onClose();
  };

  const openLink = async (url: string): Promise<void> => {
    setLinkError('');
    const result = await openExternalLink(adapter, url);
    if (!result.ok) {
      setLinkError(result.message ?? '无法打开链接，请手动复制地址在浏览器中打开。');
    }
  };

  /** 优先打开安装包内完整版；宿主未实现或失败时回退到仓库在线文档。 */
  const openFullNotice = async (): Promise<void> => {
    if (adapter.openUsageNotice) {
      try {
        const local = await adapter.openUsageNotice();
        if (local.ok) return;
      } catch {
        // 回退到仓库文档
      }
    }
    await openLink(USAGE_NOTICE_DOC_URL);
  };

  return (
    <div
      className="kr-usage-notice-backdrop"
      role="presentation"
      data-usage-notice=""
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
      onKeyDown={(event) => {
        // 使用须知叠在设置/引导之上：Esc 只关这一层，不连带关闭下面的设置。
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
    >
      <div
        className="kr-usage-notice"
        role="dialog"
        aria-modal="true"
        aria-label="使用须知与隐私说明"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="kr-usage-notice__head">
          <h2>使用须知与隐私说明</h2>
          <p className="kr-usage-notice__meta">
            应用内精简版 · 版本 {USAGE_NOTICE_VERSION} · 生效日期 {USAGE_NOTICE_EFFECTIVE_DATE} ·
            适用 {USAGE_NOTICE_APPLICABLE_VERSION}
          </p>
        </header>
        <div className="kr-usage-notice__body">
          {USAGE_NOTICE_SECTIONS.map((section) => (
            <section className="kr-usage-notice__section" key={section.title}>
              <h3>{section.title}</h3>
              {section.paragraphs.map((paragraph) => (
                <p key={paragraph}>{paragraph}</p>
              ))}
              {section.table ? (
                <div className="kr-usage-notice__table-wrap">
                  <table className="kr-usage-notice__table">
                    <thead>
                      <tr>
                        {section.table.headers.map((header) => (
                          <th key={header} scope="col">{header}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {section.table.rows.map((row, rowIndex) => (
                        <tr key={`${section.title}-${rowIndex}`}>
                          {row.map((cell, cellIndex) => (
                            <td key={`${rowIndex}-${cellIndex}`}>{cell}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
              {section.bullets.length > 0 ? (
                <ul>
                  {section.bullets.map((bullet) => (
                    <li key={bullet}>{bullet}</li>
                  ))}
                </ul>
              ) : null}
            </section>
          ))}
          <p className="kr-usage-notice__more">
            完整版见仓库文档 docs/USAGE-NOTICE.md。
          </p>
          {linkError ? (
            <p className="kr-page-error" role="alert">
              {linkError}
            </p>
          ) : null}
        </div>
        <footer className="kr-usage-notice__footer">
          <button
            type="button"
            className="kr-secondary"
            title="优先打开安装包内的完整版；不可用时打开仓库文档"
            onClick={() => void openFullNotice()}
          >
            打开完整版
          </button>
          <button
            ref={closeButtonRef}
            type="button"
            className="kr-primary"
            onClick={close}
          >
            我已阅读，关闭
          </button>
        </footer>
      </div>
    </div>
  );
}
