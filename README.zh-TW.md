> 📖 [English](README.md)

# Claude Autocomplete

VS Code 擴充套件，透過 Claude 提供行內程式碼補全（幽靈文字）。開箱即用，支援現有的 Claude Code 訂閱，或任何相容 OpenAI 的 API（Ollama、LM Studio、OpenAI 等）。

## 前置需求

- VS Code 1.85+
- Node.js 18+
- 若使用 `claude` 後端（預設）：已安裝並完成驗證的 [Claude Code CLI](https://docs.anthropic.com/en/docs/claude-code)
- 若使用 `openai-compatible` 後端：一個正在運行的相容 OpenAI API 端點

## 安裝

```bash
git clone https://github.com/liaocCM/claude-vscode-autocomplete.git
cd claude-vscode-autocomplete
npm install
npm run build
```

然後在 VS Code 中按下 **F5** 啟動擴充套件開發主機。

若要以封裝擴充套件的方式安裝：

```bash
npm run package
code --install-extension claude-autocomplete-0.1.0.vsix
```

## 使用方式

補全功能會在您輸入時自動觸發。按下 **Tab** 接受建議。

| 動作 | 快速鍵 |
|---|---|
| 手動觸發補全 | `Alt+\` |
| 切換啟用/停用 | 命令面板：「Claude Autocomplete: Toggle」 |

## 運作原理

1. 經過 250ms 的防抖後，`shouldSkipPosition()` 會判斷游標是否位於不應觸發補全的位置（例如：行內註解、字串字面值、import/require/from 陳述式、單獨的右大括號，或完整的控制流程陳述式結尾，如 `return`、`throw`、`break`）。
2. 速率限制器強制執行 `maxRequestsPerMinute`。
3. 系統會檢查快取中是否有前向輸入的可重用匹配：若使用者已繼續輸入先前快取的幽靈文字補全內容，則直接回傳剩餘後綴，無需發起新的 API 請求。
4. 若快取未命中，則使用 `<prefix>`/`<suffix>` XML 標籤建立填充中間（FIM）提示。小型檔案（≤ `smallFileThreshold` 行）會完整發送；大型檔案則以 `maxPrefixLines`/`maxSuffixLines` 加窗處理。當 `crossFileContext` 啟用時（實驗性功能），來自其他已開啟分頁及最近儲存檔案的程式碼片段，會在設定的 token 預算內，以 `<file role="context">` 區塊的形式預先附加。
5. AI 提供者透過 `Promise.race` 呼叫，使懸掛的請求在 `timeoutMs` 後被取消。
6. 回應會通過六階段後處理管線（受 Sourcegraph 啟發）：
   - **0. 品質關卡** (`isLowQuality`) — 拒絕少於 3 個字元、包含 git diff 標記、markdown 標題或長串重複字元的補全結果
   - **1. 清理** (`cleanCompletion`) — 移除 markdown 程式碼圍欄、反引號及 XML 包裝標籤
   - **2. 前綴重疊** (`removePrefixOverlap`) — 移除模型從游標前回顯的文字
   - **3. 縮排截斷** (`truncateAtIndentBoundary`) — 在作用域結束處停止；允許延續關鍵字（`elif`、`else`、`except`、`finally`、`catch`、`case`、`default`）
   - **4. 後綴重疊** (`removeSuffixOverlap`) — 若補全最後一行與後綴第一行重複則予以裁切
   - **5. 重複檢查** (`isDuplicate`) — 捨棄在前後 ±5 行內已存在的補全結果

### 後端

**`claude`（預設）** — 透過 Claude Agent SDK（串流輸入模式）維持一個持久的子程序，以降低初次冷啟動後的延遲。需要安裝並完成驗證的 Claude Code CLI，無需 API 金鑰。

**`openai-compatible`** — 向 `/v1/chat/completions` 發送標準 HTTP 請求。可與 Ollama、LM Studio、OpenAI 或任何相容伺服器搭配使用。由 `apiBaseUrl`、`apiKey` 及 `model` 控制。

## 設定

所有設定位於 VS Code 設定中的 `claude-autocomplete.*` 底下。

| 設定 | 預設值 | 說明 |
|---|---|---|
| `enabled` | `true` | 啟用/停用補全功能 |
| `provider` | `claude` | AI 後端：`claude` 或 `openai-compatible` |
| `apiBaseUrl` | `""` | 相容 OpenAI API 的基礎 URL（例如 `http://localhost:11434`）。僅在 `provider` 為 `openai-compatible` 時使用。 |
| `apiKey` | `""` | 相容 OpenAI 提供者的 API 金鑰。本機伺服器（如 Ollama）可留空。 |
| `model` | `sonnet` | 模型名稱。`claude` 後端：`haiku`、`sonnet` 或 `opus`。`openai-compatible`：伺服器接受的任何模型字串。 |
| `triggerMode` | `automatic` | 輸入時 `automatic` 自動觸發，或透過命令 `manual` 手動觸發 |
| `debounceMs` | `250` | 觸發前的延遲時間（100–2000ms） |
| `timeoutMs` | `15000` | 取消前等待回應的最長時間（3–60 秒） |
| `partialResultMs` | `3000` | 超過此延遲後回傳部分串流結果 |
| `maxPrefixLines` | `100` | 大型檔案中游標前的上下文行數 |
| `maxSuffixLines` | `50` | 大型檔案中游標後的上下文行數 |
| `smallFileThreshold` | `500` | 低於此行數的檔案會完整發送 |
| `maxRequestsPerMinute` | `60` | 速率限制 |
| `cliPath` | `claude` | Claude CLI 執行檔路徑（供 `claude` 後端使用） |
| `crossFileContext` | `false` | （實驗性）包含其他已開啟分頁及最近儲存檔案的程式碼片段 |
| `crossFileContextTokens` | `500` | 跨檔案上下文的近似 token 預算（100–2000）。僅在 `crossFileContext` 啟用時使用。 |

### 切換至相容 OpenAI 的後端

若要在本機使用 Ollama 搭配 `codellama` 模型，請在 VS Code 設定中加入：

```jsonc
{
  "claude-autocomplete.provider": "openai-compatible",
  "claude-autocomplete.apiBaseUrl": "http://localhost:11434",
  "claude-autocomplete.model": "codellama"
}
```

若要使用 OpenAI 本身：

```jsonc
{
  "claude-autocomplete.provider": "openai-compatible",
  "claude-autocomplete.apiBaseUrl": "https://api.openai.com",
  "claude-autocomplete.apiKey": "sk-...",
  "claude-autocomplete.model": "gpt-4o-mini"
}
```

## 開發

```bash
npm run watch       # rebuild on changes
npm test            # run unit tests
npm run test:watch  # run tests in watch mode
npm run lint        # type-check
```

執行單一測試檔案：

```bash
npx vitest run test/cache.test.ts
```

## 授權

MIT
