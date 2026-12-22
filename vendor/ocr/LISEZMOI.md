# Lecture d'étiquettes sur le téléphone

- `det.gz`, `rec.gz`, `fin.gz`, `dict.gz` : modèles de texte **PP-OCRv6** de [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) (© PaddlePaddle Authors, licence Apache 2.0, texte dans `LICENSE-Apache-2.0.txt`), convertis en ONNX par le projet [light-ocr](https://www.npmjs.com/package/@arcships/light-ocr-model-ppocrv6-small). Modifications faites ici : poids passés en 16 bits, dictionnaires regroupés, fichiers compressés.
  - `det` : trouve les lignes de texte (modèle « small »)
  - `rec` : lecture rapide de toute la photo (modèle « tiny »)
  - `fin` : relecture précise du tableau nutritionnel (modèle « small »)
- `ort.js`, `ort-wasm.gz` : [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) 1.31.1.

ONNX Runtime — MIT License, Copyright (c) Microsoft Corporation

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
