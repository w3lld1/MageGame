---
name: three.js в клиенте
description: Что в three.js и WebGL ломается молча; читать перед правкой src/client/render/
type: project
---

- **Результат `PMREMGenerator.fromScene` и любой `WebGLRenderTarget` освобождать целиком** (2026-12-23).
  **Why:** `texture.dispose()` у текстуры из render target ничего не освобождает и не ругается. Каждая смена арены
  оставляла в видеопамяти лишнюю текстуру неба.
  **How to apply:** хранить сам target и звать `target.dispose()`. Проверка: `renderer.info.memory.textures` не растёт
  после нескольких смен арены (в Node этого не видно, нужен браузер).
- **Свой `ShaderMaterial` заканчивать `SCREEN_GLSL`** (2026-12-23).
  **Why:** без tone mapping и sRGB материал вдвое темнее, когда низкое качество рисует сразу на экран, минуя `OutputPass`.
  **How to apply:** новый шейдер сравнить на уровнях качества 2 и 4.
