# API Central Studio

A local Windows workspace for generating images and videos with your own provider accounts. **Playground** offers the full model catalog and reference editor. **Character Lab** builds reusable drafts from a source, a character, a look and a location.

[Download the Windows x64 ZIP](https://github.com/onlyshadow1/api-central-studio/releases/latest/download/API-Central-Studio-v1.0.0-windows-x64.zip) · [All releases and checksums](https://github.com/onlyshadow1/api-central-studio/releases) · [MCP setup](docs/MCP.md)

## Get started

1. Download the Windows x64 release on Windows 10 or 11. Choose **Extract all** and open the extracted **API Central Studio** folder. The release includes its own Node.js runtime.
2. Double-click **Start API Central Studio.cmd**. Keep the PC awake. The app opens at [127.0.0.1:43917](http://127.0.0.1:43917/). The first library is empty.
3. In **Playground**, select a provider and connect your API key. Built-in integrations include APIPod, GenGen, WanAPI, Sogni and OpenAI. You can also add compatible providers. Models, prices, limits and access vary by provider.
4. Choose English, Brazilian Portuguese or Spanish from the language menu. To shut down the local server, finish any active jobs and run **Stop API Central Studio.cmd**.

The app is unsigned. Check the release checksum before running it. The source ZIP on GitHub is for developers and requires a separate Node.js installation.

## Build a take

In this source build, **Import link** accepts public Instagram Reels and Pinterest video Pins. Use **iPhone shortcut** for the [one-time Share Sheet setup](docs/Share.md).

- Drop a clip or photo in **Character Lab**. Add a character, then label each reference **Face**, **Body** or **Both**. Select **Original person** to keep the source subject.
- Choose an outfit or add a new one. For similar outfits, describe the distinguishing garment, cut, length and trim. Character references guide anatomy. The selected outfit guides clothing.
- Add a background or choose **Keep original**. For a new setting, choose a scene mode. Rotate cycles through saved backgrounds in a batch.
- Review the prompt and reference numbers. Open one or more drafts in Playground. Adjust model settings and review the estimate before generating. Batch cost review is available for supported APIPod and GenGen modes.

| Scene mode | Direction |
| --- | --- |
| Exact | Preserve the scene geometry, object placement, materials and lighting. |
| Normal | Keep the type of space and main layout. Vary props and decor. |
| Free | Use mood and light as inspiration for a different location. |

These are instructions to the generator. Models can still change clothing, anatomy or scene details. Check results before reusing them.

## Optional reference analysis

Open **Reference AI** and choose OpenAI, Claude or a compatible vision provider. Configure the vision model and API key. The key can be separate from the generation provider. The OpenAI option can reuse a connected Playground OpenAI key.

Automatic analysis starts **off**. When enabled, each new local reference photo can incur a separate vision charge, including photos added by a paired phone. Studio sends a reduced preview and optional notes to the selected provider. You can also analyze manually, edit a description, or just type your own. Changing a scene mode changes the prompt locally.

On a Windows host with the Codex desktop app signed in to ChatGPT Pro, enable **Analyze videos with Codex** separately. For each new video, including phone imports, Studio sends a grid of four small frames to Codex. This uses your plan allowance. Studio checks sign-in and available usage before each new analysis. If the check fails, a usage window reaches 95%, or paid credits are available, Studio leaves framing to you. It never switches to the photo API for video analysis. Repeated frame grids reuse results from memory for up to 45 minutes. **Analyze again** requests a fresh reading.

In Character Lab, check **Camera & framing** for each clip. Correct any missed movement or crop, then use **Camera angle** to change the shot. Drag down for a low viewpoint looking up, sideways to roll, or use the distance slider to change framing. **Reset to original** removes those changes. Review **View prompt** to see the final instructions and attached files. The guide is illustrative. Four frames can miss changes and a combined outfit card can still show details outside the crop. In Playground, adding a new video to a blank prompt fills in camera notes. If you already typed a prompt, you can apply the suggestion yourself.

To give an AI client access to the analysis and scene tools, follow [Connect a local MCP client](docs/MCP.md). The browser can use a direct vision API even when no chat client is running.

## Where your data goes

- Presets, gallery files, local results and protected keys live on the host PC under `%LOCALAPPDATA%\APICentralStudio`. Drafts and history also use the browser profile for this origin. Use the same browser to resume work. Back up important exports independently.
- A paid generation submits your selected inputs to the chosen provider. Analysis and generation are separate requests. Use material you have permission to share. Keep your API keys private and review provider storage and pricing policies.
- For private phone access use the iPhone control and follow the Tailscale pairing steps. Keep the PC running. Do not forward Studio’s port to the internet. Pair only devices you trust to use your provider credits and shared library.
- Camera Room is a separate, optional Windows installation. Its controls require local configuration. Set `STUDIO_CAMERA_HOME`, `STUDIO_CAMERA_DATA` and `STUDIO_CAMERA_READY` to the trusted installation, data and output directories before launching. Review your Camera Room profile and destinations before approving an export.
- To remove the portable program, stop it and remove the extracted folder. Personal app data and browser storage remain separate. Back them up before clearing them.

## Development

Use a current Node.js release on Windows x64. From the repository root run

```powershell
npm ci --ignore-scripts
npm test
npm start
npm stop
npm run portable
```

The portable builder verifies the pinned Windows runtime and uses production dependencies from the lockfile. It writes the archive and SHA-256 file to the sibling `api-central-studio-release` folder. See [third-party notices](THIRD_PARTY.md).

The five example frames in Playground use [mountain](https://images.unsplash.com/photo-1469474968028-56623f02e42e), [city](https://images.unsplash.com/photo-1519608487953-e999c86e7455), [lake](https://images.unsplash.com/photo-1501785888041-af3ef285b470), [coast](https://images.unsplash.com/photo-1516483638261-f4dbaf036963) and [night sky](https://images.unsplash.com/photo-1519681393784-d120267933ba) photographs from Unsplash.
