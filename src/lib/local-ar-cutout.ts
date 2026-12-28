type OrtTensor = { data: Float32Array };
type OrtResult = { output_image: OrtTensor };
type OrtSession = { run(input: Record<string, unknown>): Promise<OrtResult> };
type OrtRuntime = {
  env: { wasm: { wasmPaths: string; numThreads: number } };
  Tensor: new (type: "float32", data: Float32Array, dimensions: number[]) => unknown;
  InferenceSession: {
    create(model: Uint8Array, options: { executionProviders: string[]; graphOptimizationLevel: "all" }): Promise<OrtSession>;
  };
};

declare global {
  interface Window { ort?: OrtRuntime }
}

// ISNet background model by chenjindu/browser-remove-background (Apache-2.0), pinned to a commit.
// ONNX Runtime Web is loaded from its npm distribution (MIT). Product photos stay in this browser.
const MODEL_BASE = "https://cdn.jsdelivr.net/gh/chenjindu/browser-remove-background@2d550542847cde6a8ba7c5128584de0fab32757b/model/";
const ORT_BASE = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/";
const modelParts = ["isnet-w8.part00", "isnet-w8.part01", "isnet-w8.part02"];
let runtimePromise: Promise<OrtRuntime> | null = null;
let sessionPromise: Promise<OrtSession> | null = null;

function loadRuntime(): Promise<OrtRuntime> {
  if (window.ort) return Promise.resolve(window.ort);
  if (!runtimePromise) {
    runtimePromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = ORT_BASE + "ort.min.js";
      script.crossOrigin = "anonymous";
      script.onload = () => window.ort ? resolve(window.ort) : reject(new Error("The local image model could not start."));
      script.onerror = () => reject(new Error("The free on-device image model could not be downloaded. Check your connection and retry."));
      document.head.appendChild(script);
    }).catch((error) => {
      runtimePromise = null;
      throw error;
    });
  }
  return runtimePromise;
}

type DecodedProductImage = ImageBitmap | HTMLImageElement;

/** Safari versions without createImageBitmap can still decode through a regular Image element. */
async function decodeProductImage(source: Blob): Promise<DecodedProductImage> {
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(source, { imageOrientation: "from-image" });
    } catch {
      // Fall through to the HTMLImageElement decoder used by older mobile browsers.
    }
  }

  const objectUrl = URL.createObjectURL(source);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("This browser couldn't decode the product photo. Try a JPG or PNG image."));
      image.src = objectUrl;
    });
    return image;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function loadModel(): Promise<Uint8Array> {
  const responses = await Promise.all(modelParts.map((part) => fetch(MODEL_BASE + part, { cache: "force-cache" })));
  if (responses.some((response) => !response.ok)) throw new Error("The free on-device image model could not be downloaded. Check your connection and retry.");
  const parts = await Promise.all(responses.map((response) => response.arrayBuffer()));
  const length = parts.reduce((total, part) => total + part.byteLength, 0);
  const model = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    model.set(new Uint8Array(part), offset);
    offset += part.byteLength;
  }
  return model;
}

async function getSession(runtime: OrtRuntime): Promise<OrtSession> {
  if (!sessionPromise) {
    sessionPromise = (async () => {
      runtime.env.wasm.wasmPaths = ORT_BASE;
      runtime.env.wasm.numThreads = 1;
      return runtime.InferenceSession.create(await loadModel(), {
        executionProviders: ["wasm"],
        graphOptimizationLevel: "all",
      });
    })().catch((error) => {
      sessionPromise = null;
      throw error;
    });
  }
  return sessionPromise;
}

/** Removes a product photo's background on the current device; no image-removal API is called. */
export async function removeBackgroundLocally(source: Blob, options: { preserveFineDetails?: boolean } = {}): Promise<Blob> {
  if (!source.type.startsWith("image/")) throw new Error("Choose a supported product image.");
  if (source.size > 12 * 1024 * 1024) throw new Error("The product photo must be 12 MB or smaller.");

  const runtime = await loadRuntime();
  const session = await getSession(runtime);
  const bitmap = await decodeProductImage(source);
  try {
    const inputCanvas = document.createElement("canvas");
    inputCanvas.width = 1024;
    inputCanvas.height = 1024;
    const inputContext = inputCanvas.getContext("2d", { willReadFrequently: true });
    if (!inputContext) throw new Error("Image processing is unavailable in this browser.");
    // Keep the source aspect ratio. Stretching a tall lamp or a wide sofa into a square
    // changes its silhouette and makes thin/translucent details harder to segment.
    inputContext.fillStyle = "rgb(127, 127, 127)";
    inputContext.fillRect(0, 0, 1024, 1024);
    const fitScale = Math.min(1024 / bitmap.width, 1024 / bitmap.height);
    const fitWidth = Math.max(1, Math.round(bitmap.width * fitScale));
    const fitHeight = Math.max(1, Math.round(bitmap.height * fitScale));
    const fitX = Math.floor((1024 - fitWidth) / 2);
    const fitY = Math.floor((1024 - fitHeight) / 2);
    inputContext.drawImage(bitmap, fitX, fitY, fitWidth, fitHeight);
    const pixels = inputContext.getImageData(0, 0, 1024, 1024).data;
    const pixelCount = 1024 * 1024;
    const tensorData = new Float32Array(pixelCount * 3);
    for (let i = 0; i < pixelCount; i++) {
      tensorData[i] = (pixels[i * 4] ?? 0) / 255 - 0.5;
      tensorData[pixelCount + i] = (pixels[i * 4 + 1] ?? 0) / 255 - 0.5;
      tensorData[pixelCount * 2 + i] = (pixels[i * 4 + 2] ?? 0) / 255 - 0.5;
    }

    const result = await session.run({
      input_image: new runtime.Tensor("float32", tensorData, [1, 3, 1024, 1024]),
    });
    const mask = result.output_image.data;
    let min = Infinity;
    let max = -Infinity;
    for (const value of mask) {
      if (value < min) min = value;
      if (value > max) max = value;
    }
    if (!Number.isFinite(min) || !Number.isFinite(max) || max - min < 1e-6) {
      throw new Error("The product photo could not be separated from its background.");
    }

    const maskCanvas = document.createElement("canvas");
    maskCanvas.width = 1024;
    maskCanvas.height = 1024;
    const maskContext = maskCanvas.getContext("2d");
    if (!maskContext) throw new Error("Image processing is unavailable in this browser.");
    const maskImage = maskContext.createImageData(1024, 1024);
    for (let i = 0; i < pixelCount; i++) {
      const normalized = Math.max(0, Math.min(1, ((mask[i] ?? min) - min) / (max - min)));
      // Living products often contain thin stems, glass, bulbs and glow. A gentler
      // matte keeps more mid-confidence detail instead of deleting it as background.
      const shaped = options.preserveFineDetails
        ? Math.pow(Math.max(0, (normalized - 0.015) / 0.985), 0.72)
        : normalized;
      const alpha = Math.round(shaped * 255);
      const at = i * 4;
      maskImage.data[at] = 255;
      maskImage.data[at + 1] = 255;
      maskImage.data[at + 2] = 255;
      maskImage.data[at + 3] = alpha;
    }
    maskContext.putImageData(maskImage, 0, 0);

    const outputCanvas = document.createElement("canvas");
    const outputScale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
    outputCanvas.width = Math.max(1, Math.round(bitmap.width * outputScale));
    outputCanvas.height = Math.max(1, Math.round(bitmap.height * outputScale));
    const outputContext = outputCanvas.getContext("2d");
    if (!outputContext) throw new Error("Image processing is unavailable in this browser.");
    outputContext.drawImage(bitmap, 0, 0, outputCanvas.width, outputCanvas.height);
    outputContext.globalCompositeOperation = "destination-in";
    // Remove the letterbox padding and map only the fitted image region back to
    // the original aspect ratio.
    outputContext.drawImage(
      maskCanvas,
      fitX, fitY, fitWidth, fitHeight,
      0, 0, outputCanvas.width, outputCanvas.height,
    );
    const output = await new Promise<Blob>((resolve, reject) => {
      outputCanvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("A transparent cutout could not be created.")), "image/png");
    });
    if (output.size > 8 * 1024 * 1024) throw new Error("The transparent cutout is over 8 MB. Try a smaller product photo.");
    return output;
  } finally {
    if ("close" in bitmap && typeof bitmap.close === "function") bitmap.close();
  }
}


// SCHP ATR human parser (MIT model card), quantized INT8 ONNX (~66 MB).
// Unlike generic background removal, this model labels clothing separately from
// face, hair, arms, legs and background. All inference stays in the browser.
type GarmentOrtSession = {
  run(input: Record<string, unknown>): Promise<Record<string, { data: Float32Array; dims?: number[] }>>;
};
let garmentSessionPromise: Promise<GarmentOrtSession> | null = null;
const GARMENT_MODEL_URL = "https://huggingface.co/pirocheto/schp-atr-18/resolve/a54fa65e7e4f27f21011f652ffc0053ebb24b292/onnx/schp-atr-18-int8-static.onnx";

async function getGarmentSession(runtime: OrtRuntime): Promise<GarmentOrtSession> {
  if (!garmentSessionPromise) {
    garmentSessionPromise = (async () => {
      const response = await fetch(GARMENT_MODEL_URL, { mode: "cors", credentials: "omit" });
      if (!response.ok) throw new Error("The free clothing segmentation model could not be downloaded. Check your connection and retry.");
      const model = new Uint8Array(await response.arrayBuffer());
      runtime.env.wasm.wasmPaths = ORT_BASE;
      runtime.env.wasm.numThreads = 1;
      return runtime.InferenceSession.create(model, {
        executionProviders: ["wasm"],
        graphOptimizationLevel: "all",
      }) as Promise<GarmentOrtSession>;
    })().catch((error) => {
      garmentSessionPromise = null;
      throw error;
    });
  }
  return garmentSessionPromise;
}

/**
 * Extracts clothing pixels from a model photo using fashion-specific human parsing.
 * The parser isolates visible garment regions; it cannot invent fabric hidden by
 * arms/body or turn a worn garment into a fully laid-flat product photograph.
 */
export async function extractClothingCutoutLocally(source: Blob, category: string): Promise<Blob> {
  if (!source.type.startsWith("image/")) throw new Error("Choose a supported clothing product image.");
  if (source.size > 12 * 1024 * 1024) throw new Error("The clothing photo must be 12 MB or smaller.");

  const runtime = await loadRuntime();
  const session = await getGarmentSession(runtime);
  const bitmap = await decodeProductImage(source);
  try {
    const inputCanvas = document.createElement("canvas");
    inputCanvas.width = 512;
    inputCanvas.height = 512;
    const inputContext = inputCanvas.getContext("2d", { willReadFrequently: true });
    if (!inputContext) throw new Error("Clothing image processing is unavailable in this browser.");
    inputContext.drawImage(bitmap, 0, 0, 512, 512);
    const pixels = inputContext.getImageData(0, 0, 512, 512).data;
    const pixelCount = 512 * 512;
    const tensorData = new Float32Array(pixelCount * 3);
    const mean = [0.406, 0.456, 0.485];
    const std = [0.225, 0.224, 0.229];
    for (let i = 0; i < pixelCount; i++) {
      tensorData[i] = ((pixels[i * 4] ?? 0) / 255 - mean[0]) / std[0];
      tensorData[pixelCount + i] = ((pixels[i * 4 + 1] ?? 0) / 255 - mean[1]) / std[1];
      tensorData[pixelCount * 2 + i] = ((pixels[i * 4 + 2] ?? 0) / 255 - mean[2]) / std[2];
    }
    const result = await session.run({
      pixel_values: new runtime.Tensor("float32", tensorData, [1, 3, 512, 512]),
    });
    const logits = result.logits?.data;
    if (!logits || logits.length < 18 * pixelCount) throw new Error("The clothing segmentation model returned an invalid mask.");

    const normalizedCategory = category.toLowerCase();
    let garmentLabels: number[];
    if (/dress|jumpsuit|saree|lehenga|anarkali|sharara|co-ord|suit|sherwani|indo-western/.test(normalizedCategory)) {
      garmentLabels = [4, 5, 6, 7, 8, 17];
    } else if (/skirt|jeans|denim|trouser|pants|shorts|dhoti|waistcoat/.test(normalizedCategory)) {
      garmentLabels = [5, 6, 8];
    } else if (/dupatta|scarf|stole/.test(normalizedCategory)) {
      garmentLabels = [17, 4];
    } else {
      garmentLabels = [4, 8, 17];
    }
    const allowed = new Set(garmentLabels);
    const maskCanvas = document.createElement("canvas");
    maskCanvas.width = 512;
    maskCanvas.height = 512;
    const maskContext = maskCanvas.getContext("2d");
    if (!maskContext) throw new Error("The clothing mask could not be created.");
    const maskImage = maskContext.createImageData(512, 512);
    let selectedPixels = 0;
    for (let pixel = 0; pixel < pixelCount; pixel++) {
      let bestLabel = 0;
      let bestScore = -Infinity;
      for (let label = 0; label < 18; label++) {
        const score = logits[label * pixelCount + pixel] ?? -Infinity;
        if (score > bestScore) { bestScore = score; bestLabel = label; }
      }
      if (allowed.has(bestLabel)) {
        const at = pixel * 4;
        maskImage.data[at] = 255;
        maskImage.data[at + 1] = 255;
        maskImage.data[at + 2] = 255;
        maskImage.data[at + 3] = 255;
        selectedPixels++;
      }
    }
    if (selectedPixels < pixelCount * 0.008) throw new Error("No clear garment region was detected. Upload a front-facing garment photo or a transparent garment-only PNG.");

    maskContext.putImageData(maskImage, 0, 0);
    const outputScale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
    const outputCanvas = document.createElement("canvas");
    outputCanvas.width = Math.max(1, Math.round(bitmap.width * outputScale));
    outputCanvas.height = Math.max(1, Math.round(bitmap.height * outputScale));
    const outputContext = outputCanvas.getContext("2d");
    if (!outputContext) throw new Error("The clothing cutout could not be rendered.");
    outputContext.drawImage(bitmap, 0, 0, outputCanvas.width, outputCanvas.height);
    outputContext.globalCompositeOperation = "destination-in";
    outputContext.filter = "blur(1px)";
    outputContext.drawImage(maskCanvas, 0, 0, outputCanvas.width, outputCanvas.height);
    const output = await new Promise<Blob>((resolve, reject) => {
      outputCanvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("The clothing cutout could not be saved.")), "image/png");
    });
    if (output.size > 8 * 1024 * 1024) throw new Error("The clothing cutout is over 8 MB. Try a smaller product photo.");
    return output;
  } finally {
    if ("close" in bitmap && typeof bitmap.close === "function") bitmap.close();
  }
}
