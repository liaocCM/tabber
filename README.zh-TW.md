> 📖 [English](README.md)

# Claude Autocomplete

這是一個讓 VS Code 擁有 AI 行內補全能力的擴充套件。你在打字的時候，它會悄悄地預測你接下來要寫什麼，並以幽靈文字的方式顯示出來——覺得建議對了，按 **Tab** 接受就好。

預設使用你現有的 Claude Code 訂閱，不需要額外申請 API 金鑰。如果你想換成 Ollama、LM Studio 或 OpenAI，也可以很方便地切換。

## 前置需求

在開始之前，確認你的環境符合以下條件：

- VS Code 1.85 以上版本
- Node.js 18 以上版本
- 若使用預設的 `claude` 後端：已安裝且完成驗證的 [Claude Code CLI](https://docs.anthropic.com/en/docs/claude-code)
- 若使用 `openai-compatible` 後端：一個正在運行的相容 OpenAI API 端點（例如本機的 Ollama）

## 安裝

目前需要從原始碼建置。把專案 clone 下來、安裝相依套件、然後 build：

```bash
git clone https://github.com/liaocCM/claude-vscode-autocomplete.git
cd claude-vscode-autocomplete
npm install
npm run build
```

接著在 VS Code 裡按下 **F5**，就會啟動一個載入這個擴充套件的開發主機視窗，可以直接試用。

如果你想要正式安裝成 `.vsix` 封裝：

```bash
npm run package
code --install-extension claude-autocomplete-0.1.0.vsix
```

## 使用方式

安裝後，補全功能預設會在你打字的時候自動觸發，不需要任何設定。看到幽靈文字出現，按 **Tab** 接受，不想要就繼續打字忽略它就好。

| 動作 | 快速鍵 |
|---|---|
| 手動觸發補全 | `Alt+\` |
| 切換啟用／停用 | 命令面板：「Claude Autocomplete: Toggle」 |

## 運作原理

每次你停止輸入，背後其實發生了一連串事情，以下用一個完整的故事來說明。

你敲下最後一個字元，然後停手。擴充套件會等待 250ms（防抖），確認你真的暫停了，才開始動作——這樣就不會每打一個字就發一次請求，白白浪費資源。

等待期結束後，`shouldSkipPosition()` 會先判斷現在游標的位置值不值得補全。如果你正在打行內註解、字串字面值、`import`／`require`／`from` 陳述式，或是游標停在一個獨立的右大括號上，又或者你已經完成了 `return`、`throw`、`break` 這類控制流程陳述式，它就會直接跳過，不做任何事。這樣能避免補出一堆沒意義的建議。

通過位置檢查之後，速率限制器會確認在這一分鐘內的請求次數還在 `maxRequestsPerMinute` 之內，以免你打字特別快的時候把 API 打爆。

再來是查快取。快取是一個 LRU 結構，存了最近 50 筆、有效期 60 秒的補全結果。更聰明的是，它還支援「前向輸入匹配」：如果你上次拿到的幽靈文字補全是 `console.log(result)`，你接著又打了 `console.`，那它會直接把快取裡剩下的 `log(result)` 吐給你，完全不需要再發一次 API 請求。

快取沒命中的話，才會真正去建立提示詞。提示詞使用填充中間（Fill-in-the-Middle）格式，以 `<prefix>`／`<suffix>` XML 標籤包住游標前後的程式碼。如果檔案夠小（低於 `smallFileThreshold` 行），就把整個檔案送過去；比較大的檔案則只取游標前 `maxPrefixLines` 行和游標後 `maxSuffixLines` 行。當你開啟了實驗性的 `crossFileContext` 功能，其他已開啟分頁和最近儲存的檔案內容，也會以 `<file role="context">` 區塊的形式附上，讓模型有更多跨檔案的脈絡。

提示詞建好後，AI 提供者用 `Promise.race` 發送請求，同時掛著一個倒數計時器。超過 `timeoutMs` 就自動取消，不讓你一直等。如果你設定了 `partialResultMs`，在那個時間點之前如果串流已經有部分結果回來，也會直接回傳，不等到全部完成。

最後，模型的原始回應會通過六道後處理關卡，才會真正出現在你的編輯器裡：

- **第 0 道：品質關卡** (`isLowQuality`) — 直接丟掉少於 3 個字元、帶有 git diff 標記、markdown 標題，或是一長串重複字元的廢料補全
- **第 1 道：清理** (`cleanCompletion`) — 剝掉模型可能夾帶的 markdown 程式碼圍欄、反引號和 XML 包裝標籤
- **第 2 道：前綴重疊** (`removePrefixOverlap`) — 有時候模型會把游標前已有的程式碼再複述一遍，這一道把那部分去掉
- **第 3 道：縮排截斷** (`truncateAtIndentBoundary`) — 在作用域結束的地方停下來，避免補全衝出目前的縮排層級；但碰到 `elif`、`else`、`except`、`finally`、`catch`、`case`、`default` 這類延續關鍵字時會允許繼續
- **第 4 道：後綴重疊** (`removeSuffixOverlap`) — 如果補全的最後一行和游標後的第一行完全一樣，就把重複的部分裁掉
- **第 5 道：重複檢查** (`isDuplicate`) — 如果游標前後 ±5 行內已經有一模一樣的程式碼，就整筆丟掉，不顯示

六道關卡全部通過，才會在你的游標後面出現那道幽靈文字。

### 後端

**`claude`（預設）** — 透過 Claude Agent SDK 的串流模式，在背景維持一個持久運行的子程序。冷啟動之後，後續每次補全的延遲都會明顯比較低，因為不需要每次都重新建立連線。這個後端需要安裝並驗證過的 Claude Code CLI，不需要另外設定 API 金鑰。

**`openai-compatible`** — 對 `/v1/chat/completions` 發送標準 HTTP 請求。只要是相容 OpenAI API 格式的服務都能用，包括 Ollama、LM Studio、OpenAI，或是你自己架的任何相容伺服器。用 `apiBaseUrl`、`apiKey` 和 `model` 三個設定控制。

## 設定

所有設定都在 VS Code 的 `claude-autocomplete.*` 命名空間底下。你可以按 `Cmd+,`（macOS）或 `Ctrl+,`（Windows／Linux）開啟設定介面，搜尋 `claude-autocomplete` 就能找到全部選項。

大部分人只需要注意三件事：`provider`（選擇後端）、`model`（選擇模型）、以及如果你使用 `openai-compatible` 的話還需要填 `apiBaseUrl`。其他選項保持預設就好，有特殊需求再調。

| 設定 | 預設值 | 說明 |
|---|---|---|
| `enabled` | `true` | 全域開關，停用的話不會發出任何補全請求 |
| `provider` | `claude` | 選擇 AI 後端：`claude` 或 `openai-compatible` |
| `apiBaseUrl` | `""` | 相容 OpenAI API 的基礎 URL，例如 `http://localhost:11434`。只有 `openai-compatible` 後端才需要設定 |
| `apiKey` | `""` | 相容 OpenAI 提供者的 API 金鑰。本機的 Ollama 不需要填 |
| `model` | `sonnet` | 模型名稱。`claude` 後端可填 `haiku`、`sonnet` 或 `opus`；`openai-compatible` 後端填伺服器接受的任何模型字串 |
| `triggerMode` | `automatic` | `automatic` 代表打字時自動觸發；`manual` 代表需要按快速鍵才會觸發，適合不想要太多干擾的人 |
| `debounceMs` | `250` | 停止輸入後多久才觸發（100–2000ms）。如果覺得補全出現得太快或太慢，調這個 |
| `timeoutMs` | `15000` | 等待 AI 回應的最長時間（3–60 秒）。網路不穩或本機模型較慢時可以調高 |
| `partialResultMs` | `3000` | 超過這個等待時間後，就算串流還沒結束也先回傳已有的部分結果 |
| `maxPrefixLines` | `100` | 大型檔案中，游標前最多送幾行作為上下文 |
| `maxSuffixLines` | `50` | 大型檔案中，游標後最多送幾行作為上下文 |
| `smallFileThreshold` | `500` | 低於這個行數的檔案會整個送出去，不做截斷 |
| `maxRequestsPerMinute` | `60` | 每分鐘最多發出幾次請求，防止 API 用量爆衝 |
| `cliPath` | `claude` | Claude CLI 執行檔的路徑，在非標準安裝路徑（如 nvm 環境）時可能需要填絕對路徑 |
| `crossFileContext` | `false` | 實驗性功能：把其他已開啟分頁和最近儲存的檔案內容也一起送給模型，讓跨檔案的補全更準確 |
| `crossFileContextTokens` | `500` | 跨檔案上下文的 token 預算（100–2000），只在 `crossFileContext` 啟用時有效 |

### 切換至相容 OpenAI 的後端

如果你想在本機用 Ollama 搭配 `codellama` 模型跑補全，把這段加進你的 VS Code 設定就好：

```jsonc
{
  "claude-autocomplete.provider": "openai-compatible",
  "claude-autocomplete.apiBaseUrl": "http://localhost:11434",
  "claude-autocomplete.model": "codellama"
}
```

如果要改用 OpenAI 的雲端服務：

```jsonc
{
  "claude-autocomplete.provider": "openai-compatible",
  "claude-autocomplete.apiBaseUrl": "https://api.openai.com",
  "claude-autocomplete.apiKey": "sk-...",
  "claude-autocomplete.model": "gpt-4o-mini"
}
```

## 開發

想要修改這個擴充套件，幾個常用指令：

```bash
npm run watch       # rebuild on changes
npm test            # run unit tests
npm run test:watch  # run tests in watch mode
npm run lint        # type-check
```

只跑特定的測試檔案：

```bash
npx vitest run test/cache.test.ts
```

## 授權

MIT
