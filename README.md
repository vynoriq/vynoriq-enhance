# <img src="media/icon.png" width="56" height="56" align="top" alt="Vynoriq Enhance icon"> Vynoriq Enhance

> 🌐 **More free tools and Windows software at [vynoriq.com](https://vynoriq.com)**: [Free tools](https://vynoriq.com/tools/) · [Toolbox](https://vynoriq.com/tools/all/) · [Software](https://vynoriq.com/software/)

## In short

- **What it does:** An offline AI video enhancer for Windows. It upscales Shorts, Reels and game clips to 4K, makes them smooth 60 fps and keeps the original audio.
- **Why use it:** Sharper, smoother videos without a paid Topaz licence or uploading your clips anywhere. It runs on your own GPU.
- **Price:** Free. More free tools and software at [vynoriq.com](https://vynoriq.com).


**A free, offline AI video enhancer for Windows. Upscale Shorts, Reels and game clips to 4K, make them 60 fps, and keep the original sound. Everything runs on your own graphics card.**

[![MIT licence](https://img.shields.io/badge/licence-MIT-2f7d32)](LICENSE)
[![Windows 10 and 11](https://img.shields.io/badge/Windows-10%20%7C%2011-0078d4)](https://github.com/vynoriq/vynoriq-enhance/releases)
[![Latest release](https://img.shields.io/github/v/release/vynoriq/vynoriq-enhance?label=release)](https://github.com/vynoriq/vynoriq-enhance/releases)
[![Works offline](https://img.shields.io/badge/works-offline-555)](#privacy)
[![No account](https://img.shields.io/badge/account-not%20needed-555)](#faq)

**[⬇ Download for Windows](https://github.com/vynoriq/vynoriq-enhance/releases/latest)** · [Website](https://vynoriq.com/enhance/) · [Build from source](#build-from-source) · [Licences and credits](LICENSES.md)

![Before and after: 540p source on top, 4K export below](media/ba-sharp.webp)

*540p source (top) and the 4K export from Vynoriq Enhance (bottom), same frame. [Watch the moving before/after clip](media/ba-sharp.mp4).*

## Why

Good video upscalers cost money every month and many send your clips to a server. Vynoriq Enhance is free, needs no account and no internet, and uses open AI models that run on your own PC. Pick a preset, press **Export**, and get a sharper 4K or 1080p video with the original audio.

## Show, don't tell

Click any picture to see it at full size.

| | |
| :---: | :---: |
| ![The main window with a video loaded](media/loaded.webp) | ![Settings panel](media/settings.webp) |
| **Three-panel layout.** Your videos on the left, the picture in the middle, every setting on the right. | **Presets and fine control.** One-click presets, or set the model, size, frame rate, clean-up and colour yourself. |
| ![Side-by-side compare](media/compare.webp) | ![Zoomed compare](media/zoom.webp) |
| **Preview before you export.** Drag the line to compare the original and the result on any frame. | **Zoom in** to check small text, faces and edges. |
| ![Export in progress](media/exporting.webp) | ![Finished export](media/done.webp) |
| **Export with NVENC.** Shows each step, the time left and the frame count. | **Done.** Open the file or its folder in one click. |

## What it can do

| Feature | Details |
| --- | --- |
| One-click presets | Shorts / Reels 4K60, Game clip 4K, Old / phone video restore, Anime / cartoon 4K, Compression fix 1080p, Slow motion 4x |
| AI upscaling | **Natural** (gentle and realistic, default), **Max Sharp** (strongest detail, good for game clips), **Anime** (clean lines, flat colours), or **No AI** (only changes the size) |
| Output size | 4K, 1080p, or the same size. Exact 1080x1920 / 2160x3840 for 9:16 Shorts |
| Frame rate | 30 to 60 fps with RIFE frame interpolation, or smooth 4x slow motion at 60 fps |
| Clean up | Denoise, compression fix, sharpen, stabilise, add film grain |
| Colour | Brightness, contrast, saturation, with a one-click reset |
| Crop | Crop to 9:16 or keep the frame, with position sliders |
| Export | NVIDIA NVENC H.264 (plays everywhere), H.265 (smaller file) or AV1 (smallest). Software encoder when no NVIDIA card is found |
| Audio | The original sound is copied as it is |
| Queue | Add several videos and export them one after another |
| Updates | Optional one-click update check. Switch it off and the app never goes online |

## Speed

Measured on an NVIDIA RTX 5070 (12 GB) with Windows 11:

| Clip | Result | Time |
| --- | --- | --- |
| 8.5 s, 540p | 4K | 58 s |
| 42 s, 1080x1920 30 fps | 4K 60 fps | 7 min 50 s |

The AI models run through ONNX Runtime with DirectML, so they should also run on AMD and Intel graphics cards (tested so far only on NVIDIA). Fast NVENC export needs an NVIDIA card.

## Start

1. Download `Vynoriq-Enhance-Setup-1.0.0.exe` from [Releases](https://github.com/vynoriq/vynoriq-enhance/releases/latest) and run it.
2. Drop a video into the window, or press **Add videos**.
3. Choose a preset, for example **Shorts / Reels 4K60**, and press **Export**.

The installer is not code signed yet, so Windows may say "unknown publisher". The SHA-256 of every file is on its release page.

**Needs:** Windows 10 or 11 (64-bit), a DirectX 12 graphics card, about 1 GB of free space for the app and enough space for your exported videos.

## Privacy

Your videos never leave your computer. The app blocks all network requests except one optional check of the latest version number on vynoriq.com, which you can switch off in the app.

## Models and tools

| Part | Used for | Licence |
| --- | --- | --- |
| [2xNomosUni_span_multijpg_ldl](https://github.com/Phhofm/models) by Phhofm | Natural model | CC BY 4.0 |
| [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) general-x4v3, wdn-x4v3, animevideov3 | Max Sharp and Anime models | BSD 3-Clause |
| [RIFE](https://github.com/hzwer/Practical-RIFE) v4.6 via [rife-ncnn-vulkan](https://github.com/nihui/rife-ncnn-vulkan) | 60 fps and slow motion | MIT |
| [ONNX Runtime](https://github.com/microsoft/onnxruntime) with DirectML | Runs the AI models on the GPU | MIT |
| [FFmpeg](https://ffmpeg.org) (GPL build) | Reading, filtering and encoding video | GPL v3, [full source](https://github.com/vynoriq/vynoriq-enhance-ffmpeg/releases) |
| [Electron](https://www.electronjs.org), [Vite](https://vite.dev) | App window and build | MIT |

Full texts and the changes we made are in [LICENSES.md](LICENSES.md) and [licences/](licences).

## Build from source

You need Node.js 20 or newer on Windows.

```
npm install
npm run dev      # the window in a browser, for design work
npm start        # build and open the app
npm run dist     # build the installer into release/
```

The engine files are not stored in this repository because of their size. Put them in `engine/` before `npm start` or `npm run dist`:

| Folder | What goes in it | Where to get it |
| --- | --- | --- |
| `engine/ffmpeg/` | `ffmpeg.exe`, `ffprobe.exe` | A GPL FFmpeg build for Windows, for example from [gyan.dev](https://www.gyan.dev/ffmpeg/builds/) |
| `engine/rife/` | `rife-ncnn-vulkan.exe`, `vcomp140.dll`, the `rife-v4.6` model folder | [rife-ncnn-vulkan releases](https://github.com/nihui/rife-ncnn-vulkan/releases) |
| `engine/models/` | The `.onnx` models | Made with the scripts in [tools/](tools): `export_onnx.py` converts the original model files to ONNX |

## FAQ

**Is it really free?** Yes. No trial, no watermark, no account and no paid plan.

**Does it need the internet?** No. Only the optional update check uses it.

**Does it work without an NVIDIA card?** The AI part works on any DirectX 12 card. Export then uses the software encoder, which is slower.

**Can it fix faces?** Not yet. A face fix is planned for a later version.

**Which videos can I use?** Any video you have the rights to: MP4, MOV, MKV, WebM, AVI and other formats FFmpeg can read.

## Roadmap

- Face fix
- More AI models to choose from
- Code-signed installer

Found a problem? Please [open an issue](https://github.com/vynoriq/vynoriq-enhance/issues).

## More free apps from Vynoriq

| App | What it does |
| --- | --- |
| [ShowMe](https://github.com/vynoriq/showme) | Teaches you any Windows program on your own screen, or does it for you |
| [Free Tools](https://github.com/vynoriq/free-tools) | Free browser tools from vynoriq.com |
| [Voice Studio](https://github.com/vynoriq/voice-studio) | Voice cloning, voice design and dubbing on your own PC |

## Licence

The Vynoriq Enhance app code is under the [MIT licence](LICENSE). The AI models, FFmpeg and the other parts keep their own licences, listed in [LICENSES.md](LICENSES.md).

## More from Vynoriq

🌐 **Visit [vynoriq.com](https://vynoriq.com)** for more free tools and software, all free to start and with no sign-up:

- **[Free browser tools](https://vynoriq.com/tools/)**: PDF, images, video, Urdu, construction calculators. Everything runs in your browser and nothing is uploaded.
- **[Toolbox](https://vynoriq.com/tools/all/)**: hundreds of small tools in one place.
- **[Windows software](https://vynoriq.com/software/)**: Planner Pro, Commercial, DocControl, ShowMe, Dub, Enhance and more.
