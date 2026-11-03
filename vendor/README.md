# Qwen runtime

`qwen.js` is the inference engine extracted verbatim from the second script in `index.html` at commit `0d12df2`. Only the final initialization and named export were added. Its application-specific loader and comparison code now live in `src/model.js`.

This bundle contains the existing WebGPU kernels, tokenizer, GGUF loading/cache, and custom neuron/concept steering and activation capture. The repository did not include its original unbundled sources or a reproducible upstream dependency reference. Keep it isolated rather than replacing it with an unverified package that may omit those features; preserve any embedded notices when updating it.

SHA-256 of the extracted file including its export:

```text
4ca64490c834c1523ac4ef5e47ce26988aa57308281be21a0fdc4d9d1133306f
```

Vite emits this as a separate dynamic chunk. Opening the interface does not fetch or execute it. Clicking **Load model** imports it and then requests the checkpoint. Changes to this engine need validation on an actual WebGPU device with the checkpoint; model-free UI and numerical unit tests are not inference tests.
