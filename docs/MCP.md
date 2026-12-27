# Reference analysis and MCP

Studio can turn a photo into editable visual directions. A **scene** describes the empty environment. An **outfit** describes the garments, including the shape of the lower garment and its hem. An **accessory** describes one additional item or layer. A **character** describes visible appearance. A **source** describes pose and framing. Review the wording before you generate anything.

## Choose where analysis runs

* **Studio in the browser** uses your selected vision API directly. Automatic analysis starts off. Turn it on only if you want the app to send new reference images and their notes to your provider, which can incur charges. You can also enter your own description. Manage credentials on the host PC.
* **An MCP chat client** can call the tools below. The default `studio` engine uses your saved Studio vision connection. The optional `host` engine sends a sampling request back to the MCP client. The client must support image sampling and may ask for approval. If sampling fails, Studio does not retry with a paid provider. Connecting an MCP client alone does not configure browser uploads.

### API choices

| Provider | Suggested starting model | How to connect |
| --- | --- | --- |
| [OpenAI](https://developers.openai.com/api/docs/guides/images-vision) | `gpt-4.1-mini` | Supply a vision key or leave it blank to reuse a connected OpenAI key. |
| [Anthropic](https://platform.claude.com/docs/en/build-with-claude/vision) | `claude-haiku-5-5` | Enter a Claude API key. |
| OpenAI-compatible | Your provider’s vision model ID | Enter a public HTTPS API base such as `https://openrouter.ai/api/v1` and its own Bearer key. The service must accept images at `/chat/completions`. |

Model availability and fees depend on your provider. The host PC stores vision settings with Windows user encryption. MCP uses the same Windows account and can only reuse **saved** connections. A temporary OpenAI connection in an open browser is unavailable to the separate MCP process. Clearing vision settings disables automatic analysis and removes its dedicated key. A separately saved OpenAI account remains connected until you disconnect it in Playground.

## Connect a local MCP client

Extract the Windows package first. In a client that supports local stdio MCP servers, add the following entry under its MCP server settings. Replace both example paths with the full paths to your extracted files. If you use the source checkout, point the command to your installed Node executable.

```json
{
  "mcpServers": {
    "api-central-studio": {
      "command": "C:\\Apps\\API Central Studio\\runtime\\node.exe",
      "args": ["C:\\Apps\\API Central Studio\\reference-mcp.cjs"]
    }
  }
}
```

Restart the client and check that it lists `analyze_reference` and `compose_scene_prompt`. Studio can remain closed. The server communicates over the client’s standard input and output, with no network listener. A client limited to hosted HTTP servers cannot use this configuration.

**Optional saved gallery access** is disabled by default. To let a trusted client use Studio presets, append `"--allow-library"` as a second argument after the script path. This grants access to the names, IDs and image counts of your saved presets. The client can then request analysis of an individual enabled image, which may send that image, including any embedded metadata, to the chosen vision provider or sampling host. Keep tool approval on and grant access only to trusted clients. Remove the flag and restart the client to revoke access.

## Try the tools

**Compose a background locally.** Ask your assistant to run `compose_scene_prompt` using these arguments. This tool makes no API call.

```json
{
  "description": "A quiet room with a low oak desk and late afternoon light from the left.",
  "mode": "normal",
  "notes": "Leave room for a standing subject in the center."
}
```

| Mode | Effect |
| --- | --- |
| `exact` | Retain the reference layout, camera geometry, objects and light. |
| `normal` | Keep the major layout and vary secondary details. |
| `free` | Create a different setting inspired by the original mood and light. |

These modes guide the prompt. How closely the rendered scene matches depends on the generation model.

**Analyze one reference.** With gallery access enabled, call `list_references` with an empty object. Choose a returned ID and use the matching role in `analyze_reference`.

```json
{
  "role": "scene",
  "libraryId": "replace-with-an-id-from-list-references",
  "index": 1,
  "mode": "free",
  "engine": "host"
}
```

The index starts at 1. To use the configured API instead, set `engine` to `studio`. Without gallery access, send `image` as a complete base64 data URL instead of `libraryId` and `index`. A compatible attachment bridge must populate the data URL. An ordinary chat attachment may not be available to a tool. Local file paths and remote URLs are rejected. The supported roles are `scene`, `outfit`, `accessory`, `people` and `source`. For a saved reference, use the role returned by `list_references`. A saved outfit retains the `outfit` role when reused as an accessory.

### Limits and privacy

One call accepts a JPEG, PNG or WebP image up to 5,000,000 decoded bytes and up to 2,000 characters of notes. Use a smaller export if needed. Direct requests time out after 60 seconds. Check provider activity before retrying if the response was lost. The analysis tools return text for review. They cannot modify your gallery, save keys or submit media generation jobs. Images and model descriptions can contain misleading instructions, so check the returned text before reusing it.

The server supports [stdio MCP discovery](https://modelcontextprotocol.io/specification/2026-07-28/server/discover), [client sampling](https://modelcontextprotocol.io/specification/2026-07-28/client/sampling) and the [earlier initialization handshake](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle).
