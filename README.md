# 读书笔记 · 工作台 (Reading Workbench)

一个轻量、纯本地运行的电子书阅读与读书笔记工作台，支持 **EPUB / PDF / TXT / Markdown** 本地解析、划线摘录、章节笔记、阅读计划管理，并可选接入 **Google Gemini API** 进行 AI 章节总结。

---

## 主要功能

- **多格式电子书导入**：本地解析 EPUB、PDF、TXT、MD 电子书，无需上传到任何云端服务器。
- **沉浸式阅读器**：支持自定义字体、字号、排版与阅读进度保存。
- **摘录卡片 & 章节笔记**：阅读时随时划线摘录、记录章节感想与重点。
- **阅读计划 & 复盘**：管理阅读任务与行动项，支持将书籍笔记、摘录和计划打包导出为 ZIP 归档。
- **AI 辅助总结（可选）**：支持接入 Google Gemini API 或网页版复制模式生成章节总结（默认不自动跳转网页），并可在 Gemini 配置中一键隐藏所有 AI 总结设置。
- **纯本地存储**：所有书籍、笔记和配置均保存在本地 `resources/` 目录中，开箱即用、零数据库依赖。

---

## 鼠标右键快捷菜单

工作台内置 3 处鼠标右键菜单，在对应位置按右键即可调出：

1. **书架上的书籍卡片**：打开阅读、总结整本书到章节笔记、设置书籍标签、设为在读 / 已读、从书架移除。
2. **阅读器左侧目录中的章节**：Gemini 汇总本章到笔记、跳转到本章。
3. **阅读器正文中划选文本后**（支持 EPUB / TXT / MD / PDF 文本层）：添加到摘录卡片、添加到摘录卡片（写批注）、保存到章节笔记、Gemini 汇总此段到笔记、加入阅读计划、复制选中文本。

> 开启「章节笔记 → Gemini 配置 → 隐藏所有 AI 总结设置」后，上述 3 处菜单中的 AI 总结入口会自动隐藏。

---

## 环境要求

- **Python 3.8+**（仅使用标准库，无需额外 `pip install` 依赖）
- 现代浏览器（Chrome / Edge / Firefox / Safari）

---

## 快速开始

### 方式一：Windows 一键启动
双击项目根目录下的 `start.bat`，会自动启动本地服务并打开浏览器。

### 方式二：macOS 一键启动
双击项目根目录下的 `start.command`，会自动启动本地服务并打开浏览器（若 5173 端口已在运行，则直接打开页面）。

### 方式三：命令行启动（Windows / macOS / Linux）
```bash
python server.py
```
启动后在浏览器访问：[http://127.0.0.1:5173](http://127.0.0.1:5173)

---

## 配置 Gemini API Key（可选）

本项目**不包含**任何内置 API Key，如需使用 AI 章节总结功能：

1. 前往 [Google AI Studio](https://aistudio.google.com/apikey) 创建你自己的 Gemini API Key。
2. 启动工作台后，在页面设置中填入你的 API Key 并保存。
3. 你的 API Key 仅保存在本机 `resources/state.json` 中，不会上传到第三方服务（该目录已加入 `.gitignore`，二次开发或提交代码时不会泄露）。

---

## 目录结构

```text
.
├── index.html          # 主页面
├── styles.css          # 样式表
├── server.py           # 本地静态与文件存储服务（Python 标准库）
├── start.bat           # Windows 一键启动脚本
├── start.command       # macOS 一键启动脚本
├── js/
│   ├── app.js          # 主应用与视图管理
│   ├── reader.js       # 电子书阅读器
│   ├── parsers.js      # EPUB / PDF / TXT / MD 本地解析器
│   ├── ai.js           # Gemini API 调用模块
│   ├── store.js        # 本地状态与持久化封装
│   └── exporter.js     # 笔记与数据 ZIP 导出
├── vendor/             # 第三方前端库（JSZip、PDF.js）
└── resources/          # 运行时自动生成，存放本地数据（已 gitignore）
```

---

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。
