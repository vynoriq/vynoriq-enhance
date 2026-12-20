VYNORIQ ENHANCE - LICENCES AND CREDITS
======================================

Vynoriq Enhance is free software from Vynoriq (vynoriq.com). Your videos are processed
on your own computer and are never uploaded. The app only asks vynoriq.com for the
latest version number, and you can switch that off. You may install and use it at no
cost. The app is provided "as is", without warranty of any kind. You are responsible
for having the rights to the videos you process.

Vynoriq Enhance is built on the open-source models and tools listed below. Each one
keeps its own licence. Thank you to all of their authors.

The full licence texts and third-party notices are also installed with the app, in the
folder resources\licences (and in LICENSES.chromium.html for the app window).


1. AI model "Natural": 2xNomosUni_span_multijpg_ldl
---------------------------------------------------
Used for: the default "Natural" upscaling model.
Author: Philip Hofmann (Phhofm). Source: https://github.com/Phhofm/models
Licence: Creative Commons Attribution 4.0 International (CC BY 4.0)
         https://creativecommons.org/licenses/by/4.0/
Changes made by Vynoriq: the original weights were converted to ONNX format and wrapped
so the model takes and returns 8-bit RGB frames; a half-precision (fp16) copy was also
made. A step was added after the model that restores the brightness and colour of the
source video. The learned weights themselves were not changed.
Architecture: SPAN, "Swift Parameter-free Attention Network for Efficient
Super-Resolution" (Wan et al., NTIRE 2024).


2. AI models "Max Sharp" and "Anime" (Real-ESRGAN)
--------------------------------------------------
Used for: "Max Sharp" = realesr-general-x4v3 blended with realesr-general-wdn-x4v3 at
fixed strengths (0, 25, 50, 75, 100) for the denoise slider, the same blend Real-ESRGAN
itself uses. "Anime" = realesr-animevideov3. All converted to ONNX (fp32 and fp16) with
8-bit RGB input and output.
Source: https://github.com/xinntao/Real-ESRGAN
Licence: BSD 3-Clause

  BSD 3-Clause License

  Copyright (c) 2021, Xintao Wang
  All rights reserved.

  Redistribution and use in source and binary forms, with or without
  modification, are permitted provided that the following conditions are met:

  1. Redistributions of source code must retain the above copyright notice, this
     list of conditions and the following disclaimer.

  2. Redistributions in binary form must reproduce the above copyright notice,
     this list of conditions and the following disclaimer in the documentation
     and/or other materials provided with the distribution.

  3. Neither the name of the copyright holder nor the names of its
     contributors may be used to endorse or promote products derived from
     this software without specific prior written permission.

  THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
  AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
  IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
  DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
  FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
  DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
  SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
  CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
  OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
  OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.


3. ONNX Runtime and DirectML
----------------------------
Used for: running the AI models on your graphics card (any DirectX 12 GPU: NVIDIA, AMD
or Intel), with a CPU fallback.
ONNX Runtime and onnxruntime-node: https://github.com/microsoft/onnxruntime
  Licence: MIT. Copyright (c) Microsoft Corporation. (MIT text in section 10.)
  Texts: licences\ONNXRuntime-LICENSE.txt, ONNXRuntime-ThirdPartyNotices.txt
DirectML.dll: Microsoft DirectML redistributable, shipped with ONNX Runtime.
  Copyright (c) Microsoft Corporation. Redistributed under Microsoft's DirectML
  licence terms: https://www.nuget.org/packages/Microsoft.AI.DirectML
  Texts: licences\DirectML-LICENSE.txt, DirectML-ThirdPartyNotices.txt
dxcompiler.dll: DirectX Shader Compiler, https://github.com/microsoft/DirectXShaderCompiler
  Licence: University of Illinois/NCSA Open Source License (LLVM).
  Texts: licences\dxcompiler-LICENSE.txt, dxcompiler-ThirdPartyNotices.txt


4. rife-ncnn-vulkan (rife-ncnn-vulkan.exe)
------------------------------------------
Used for: frame interpolation (higher fps and slow motion).
Source: https://github.com/nihui/rife-ncnn-vulkan
Licence: MIT. Copyright (c) 2020 nihui. (MIT text in section 10.)
vcomp140.dll next to it is the Microsoft Visual C++ OpenMP runtime, Copyright (c)
Microsoft Corporation, redistributed under the Microsoft Visual Studio licence terms.


5. RIFE model v4.6 (Practical-RIFE)
-----------------------------------
Used for: frame interpolation, the model weights inside the rife-v4.6 folder.
Source: https://github.com/hzwer/Practical-RIFE and https://github.com/hzwer/ECCV2022-RIFE
Paper: Huang, Zhang, Heng, Shi, Zhou. "Real-Time Intermediate Flow Estimation for
Video Frame Interpolation", ECCV 2022.
Licence: MIT. Copyright (c) hzwer (Zhewei Huang) and contributors. (MIT text in section 10.)


6. ncnn
-------
Used inside the RIFE engine.
Source: https://github.com/Tencent/ncnn
Licence: BSD 3-Clause. Copyright (C) 2017 Tencent. All rights reserved.
Text: licences\ncnn-LICENSE.txt


7. FFmpeg (engine/ffmpeg/ffmpeg.exe and ffprobe.exe)
----------------------------------------------------
Used for: reading videos, deinterlace, stabilise (vid.stab), crop, denoise, colour,
encoding (NVENC, x264, x265, SVT-AV1) and audio.
Build: FFmpeg 9.0.2 "full" static Windows build by Gyan Doshi, https://www.gyan.dev/ffmpeg/builds/
Licence: GNU General Public License version 3 (GPL v3). The full licence text is in
engine/ffmpeg/LICENSE-GPLv3.txt and the build configuration (with every library it
includes) is in engine/ffmpeg/README-build.txt.
Source code: the source of this FFmpeg build (commit 946fcce07b) and of the libraries in
it can be downloaded, free of charge, from the same page as this app:
https://vynoriq.com/enhance/#licences
You can also write to support@vynoriq.com and we will send it to you.
FFmpeg runs as a separate program; the rest of Vynoriq Enhance is not a derivative of it.
FFmpeg is a trademark of Fabrice Bellard.


8. Electron and Chromium
------------------------
Used for: the app window.
Source: https://www.electronjs.org
Licence: MIT. Copyright (c) Electron contributors, GitHub Inc. Chromium licences are
listed in LICENSES.chromium.html inside the app folder.


9. Inter typeface
-----------------
Source: https://github.com/rsms/inter
Licence: SIL Open Font License 1.1. Copyright 2016 The Inter Project Authors.
Text: licences\Inter-OFL.txt


10. MIT licence text (applies to sections 3, 4, 5 and 8)
-------------------------------------------------------
  Permission is hereby granted, free of charge, to any person obtaining a copy
  of this software and associated documentation files (the "Software"), to deal
  in the Software without restriction, including without limitation the rights
  to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
  copies of the Software, and to permit persons to whom the Software is
  furnished to do so, subject to the following conditions:

  The above copyright notice and this permission notice shall be included in all
  copies or substantial portions of the Software.

  THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
  IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
  FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
  AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
  LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
  OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
  SOFTWARE.


Not used
--------
CodeFormer is NOT used in this app, because its licence does not allow commercial use.
