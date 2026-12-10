# 字型授權說明 / Font licenses

本目錄（`packages/backend/assets/fonts`）內的字型檔會隨本服務一併散布
（以 `/static-assets/fonts/` 對外提供），前端對應的 `@font-face` 宣告位於
`packages/frontend/src/styles-font/`。

本檔案列出每一個隨附字型的著作權與授權條款。制式授權條款全文放在
[`licenses/`](./licenses/) 目錄下；作者自訂聲明則整理於
[`licenses/AUTHOR-DECLARED.txt`](./licenses/AUTHOR-DECLARED.txt)。

---

## 一、隨本專案散布的字型（bundled）

| 檔案 | 字型名稱 | 著作權 | 授權條款 | 上游 / 來源 |
| --- | --- | --- | --- | --- |
| `ChillRoundGothic/*.woff` | 寒蟬全圓體 (Chill Round Gothic) | © 2014–2021 Adobe（Source Han Sans），with Reserved Font Name 'Source'；© 2023 ChillType，with Reserved Font Name 'ChillRounded' | SIL OFL 1.1 | https://github.com/Warren2060/ChillRoundGothic |
| `GenRyuMin/GenRyuMin2TC-R.woff2` | 源流明體 (GenRyuMin2 TC) | ButTaiwan（衍生自 Source Han Serif） | SIL OFL 1.1 | https://github.com/ButTaiwan/genryu-font |
| `Lexend-VariableFont_wght.ttf` | Lexend | Copyright 2019 The Lexend Project Authors | SIL OFL 1.1 | https://github.com/googlefonts/lexend |
| `fusion-pixel/*.woff2` | 縫合像素字體 (Fusion Pixel) | Copyright (c) 2022 TakWolf，with Reserved Font Name 'Fusion Pixel' | SIL OFL 1.1 | https://github.com/TakWolf/fusion-pixel-font |
| `jf-openhuninn-2.1.woff2` | jf open 粉圓 2.1 | Copyright (c) 2020–2024 justfont Co., Ltd.，商標 openhuninn is a trademark of justfont Co., Ltd. | SIL OFL 1.1（漢字部分源自 Kosugi Maru © 2010 MOTOYA CO.,LTD.，Apache-2.0；拉丁部分源自 Varela Round，OFL 1.1） | https://github.com/justfont/open-huninn-font |
| `MaoKenTangYuan0.12.woff2` | 貓啃網糖圓體 (MaoKen TangYuan) | Copyright (c) 2020 Maoken, NFSL2001，with Reserved Font Names 'TangYuan' / 'Tang Yuan' | SIL OFL 1.1（漢字部分源自 Kosugi Maru / jf open 粉圓，Apache-2.0 與 OFL 1.1） | https://www.maoken.com/ |
| `clearhanserif.original.v1.07.woff2` | 屏顯臻宋 (Clear Han Serif) | © chncwk（衍生自思源宋體） | SIL OFL 1.1 | https://www.maoken.com/freefonts/3329.html |
| `chongxi_seal.woff2` | 崇羲篆體 (Chong Xi Small Seal) | Typeface © Academia Sinica. 2022. All Rights Reserved. | CC BY-ND 3.0 TW（姓名標示─禁止改作 3.0 台灣） | https://xiaoxue.iis.sinica.edu.tw/chongxi/ |
| `YiShanBeiZhuanTi.ttf` | 嶧山碑篆體 | 咸陽職業技術學院《嶧山石刻字庫開發》項目（指導教師 陳業欣） | 作者聲明授權：免費商用、不得修改或製作衍生版本、禁止單獨販售字庫 | https://www.maoken.com/freefonts/21952.html |
| `sharkey-icons/` | Sharkey Icons (`shark-font`) | 本專案（Sharkey）自身作品，由 Fontello 產生 | 與本儲存庫相同（AGPL-3.0，見根目錄 `LICENSE`） | 本儲存庫 |

授權全文：

- SIL OFL 1.1 — [`licenses/OFL-1.1.txt`](./licenses/OFL-1.1.txt)
  （官方 FAQ：https://openfontlicense.org）
- Apache License 2.0 — [`licenses/Apache-2.0.txt`](./licenses/Apache-2.0.txt)
  （用於 jf open 粉圓、貓啃網糖圓體中源自 Kosugi Maru 的部分）
- CC BY-ND 3.0 TW — [`licenses/CC-BY-ND-3.0-TW.txt`](./licenses/CC-BY-ND-3.0-TW.txt)
- 作者聲明授權 — [`licenses/AUTHOR-DECLARED.txt`](./licenses/AUTHOR-DECLARED.txt)

### 散布時需要特別留意的字型

- **崇羲篆體**：CC BY-ND 3.0 TW，可自由再散布（含商業使用），但**不得散布
  改作（修改字形）後的版本**，且必須保留姓名標示。若要修改字形，請先取得
  著作權人授權。本專案僅以 WOFF2 格式封裝原字型，未修改字形。
- **嶧山碑篆體**：作者聲明授權允許免費商用與嵌入散布，但**不得修改字型或
  製作衍生版本**，也不得將字庫檔案本身當作商品單獨販售。
- 其餘 OFL 1.1 字型：可自由使用、修改、再散布與隨軟體一併散布；修改後的
  版本不得使用字型中的保留名稱（Reserved Font Name），且必須同樣以
  OFL 1.1 釋出。單獨販售字型檔本身則被禁止。

---

## 二、執行時由第三方 CDN 載入的字型（不隨本專案散布）

以下字型未包含在本儲存庫中，而是由前端樣式以 `@import` 從第三方服務載入，
其授權與可用性由該服務及字型作者決定（本專案僅引用其 CSS）。

| 字型 | 引用位置 | 授權 / 備註 |
| --- | --- | --- |
| 源雲明體 (GenWanMin2 TC) | `styles-font/genwanmin2.scss`（static.zeoseven.com） | SIL OFL 1.1，https://github.com/ButTaiwan/genwan-font |
| 霞鶩文楷 / 霞鶩文楷 TC (LXGW WenKai) | `styles-font/lxgw-wenkai.scss`（jsDelivr、Google Fonts） | SIL OFL 1.1，https://github.com/lxgw/LxgwWenKai |
| 霞鶩漫黑 (LXGW Marker Gothic) | `styles-font/lxgw-marker-gothic.scss` | SIL OFL 1.1，https://github.com/lxgw/LxgwMarkerGothic |
| 京華老宋體 (KingHwa_OldSong) | `styles-font/jinghualaosong.scss` | 作者聲明免費商用、可嵌入散布，見 [`licenses/AUTHOR-DECLARED.txt`](./licenses/AUTHOR-DECLARED.txt) |
| 文源圓體 (WenYuan Rounded SC VF) | `styles-font/wen-yuan-rounded.scss` | 衍生自思源黑體體系，授權以字型發布方聲明為準 |

此外，樣式表還會引用系統字型（`Hiragino Maru Gothic Pro`、`BIZ UDGothic`、
`Roboto`、`Arial`、`Times New Roman` 等）。這些字型不會隨本專案散布，改用
使用者系統中的版本，因此不需要在此附上授權。

---

## 更新此清單時

新增或替換字型檔時，請一併更新上表，並確認：

1. 字型檔的 name table（ID 0、13、14）中記載的著作權與授權；
2. 若為 OFL 字型，保留名稱（Reserved Font Name）是否被正確保留；
3. 若為 CC 或作者聲明授權，是否允許「隨軟體再散布」以及「以 Web 字型格式
   轉換」；
4. 必要時把新的授權全文放入 `licenses/`，並在本檔與根目錄 `COPYING` 中引用。
