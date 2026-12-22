<p align="center"><img src="assets/banner.svg" alt="MONK OS — Your World. Your System. Your Control." width="100%"/></p>

# MONK OS

### YOUR WORLD. YOUR SYSTEM. YOUR CONTROL.

**A Digital Monk Creation · Developed by RiTik JhA**

[![Live](https://img.shields.io/badge/LIVE-monk--os--eight.vercel.app-00D9F5?style=for-the-badge)](https://monk-os-eight.vercel.app)
[![Portfolio](https://img.shields.io/badge/Portfolio-Digital%20Monk-7654E8?style=for-the-badge)](https://digital-monk-six.vercel.app)

**▶ Live:** https://monk-os-eight.vercel.app
**Portfolio:** https://digital-monk-six.vercel.app

MONK OS is a browser-powered Linux environment. It boots a **real Linux
kernel (6.8 series)** to a working **BusyBox shell** directly in your
browser using WebAssembly x86 emulation (v86). No installation, no
dual-boot, no server: the whole system runs client-side on your device,
and closing the tab leaves your machine untouched.

## Boot Terminal

<p align="center"><img src="assets/boot-terminal.svg" alt="MONK OS boot terminal animation" width="100%"/></p>

## Features

- **Real Linux, not a mockup** — genuine kernel boot output, then a real
  BusyBox shell. Try `uname -a`, `dmesg`, `ls`, `ps`, `cat /proc/cpuinfo`.
- **Boot Terminal** — one click boots the actual emulator in a cinematic
  terminal panel, with a live boot-status indicator that reflects the real
  emulator state (initializing → loading kernel → starting system →
  BusyBox ready → system online).
- **One system, two doors** — ENTER MONK OS and BOOT TERMINAL share the
  same running emulator instance; switch between framed and full-screen
  without rebooting.
- **Cinematic 3D hero** — Three.js metallic energy core with orbital rings,
  volumetric-style light beams and the original Digital Monk artwork.
- **Matrix atmosphere** — code-rain in both corners, micro-glitch effects,
  scanlines and a premium dark titanium design system.
- **Explore page** — searchable catalogue of the real commands and tools
  available inside the image, each launching straight into the OS.
- **Sound identity** — original WebAudio synth interface sounds (click,
  navigation, boot, kernel-ready), off until you enable them, with a
  persistent toggle and volume.
- **Mobile aware** — adaptive 3D quality, lighter effects, touch-friendly
  terminal input with ready command buttons.

## Technology

<p align="center"><img src="assets/architecture.svg" alt="MONK OS architecture: User to Browser to WASM emulation to Linux kernel to BusyBox shell" width="100%"/></p>

```text
User → Web Browser → WASM x86 Emulation (v86) → Linux Kernel 6.8
     → BusyBox Shell → Commands & Tools
```

- HTML5 / CSS / JavaScript (no build step)
- Three.js for the 3D hero (loaded from CDN)
- v86 WebAssembly x86 emulator with SeaBIOS firmware
- Linux kernel + BusyBox system image, downloaded on first launch

## Run locally

Serve the folder with any static server (the emulator assets need HTTP):

```bash
npx serve .
# or
python3 -m http.server 8000
```

Then open `http://localhost:8000`. First launch downloads about **13 MB**
of system image. Modern Chrome, Edge, Firefox and Safari are supported;
desktop gives the best experience, mobile works but is slower.

## Honest limitations

- **Terminal-first today.** MONK OS boots to a working BusyBox shell with
  classic Unix tools. A graphical desktop is a future roadmap aspiration,
  not part of the current image — no fake desktop is shown anywhere.
- **No guest internet.** Networking from inside the emulator is not
  available; tools that need the internet are labelled as such.
- **No persistence.** Files created inside the guest live only for the
  session; closing or rebooting clears them.
- **First-boot download.** The ~13 MB system image downloads on first
  launch, so the first boot takes a few seconds.

## Repository note

This repository contains the complete website source (HTML, CSS,
JavaScript). Binary artwork files (`assets/logo.webp`,
`assets/logo-sm.webp`, `assets/favicon.png`) are served from the live
deployment and are not included in this text snapshot; the site falls
back gracefully without them, and the live site has them in place.

## Licence

The MONK OS website code is released under the [MIT License](LICENSE).
Open-source components it runs (v86, SeaBIOS, Linux kernel, BusyBox,
Buildroot, Three.js) remain under their own licences — BSD, LGPL, GPL
and MIT respectively. See [LICENSES.txt](LICENSES.txt) for the full list
and notices. No open-source component is claimed as original MONK OS work.

---

**MONK OS — A Digital Monk Creation**
**Developed by RiTik JhA** · [Portfolio](https://digital-monk-six.vercel.app) · [GitHub](https://github.com/mrdigitalmonk)
