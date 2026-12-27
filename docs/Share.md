# Send to Studio

## On your computer

Open [Import link](http://127.0.0.1:43917/#import) in **Character Lab → Videos**. Paste a public Instagram Reel or Pinterest video Pin link. A caption containing a link works too. **Recent shares** lets you reopen clips from a paired phone.

## On your iPhone

1. Sign in to Tailscale on both devices with the same account. Keep the PC awake with Studio running. Open [iPhone shortcut](http://127.0.0.1:43917/#iphone-shortcut) **on the PC** and select **Pair iPhone**. Review [Tailscale HTTPS](https://tailscale.com/docs/how-to/set-up-https-certificates) before enabling it. Certificate logs publish the device DNS name.
2. Scan the one-time QR code within five minutes, or use a reusable code as described below. Use your default iPhone browser. Open **Videos → iPhone shortcut** there. Tap **Copy prefix**. Keep this prefix private. With reusable pairing, Studio recognizes up to six shortcut prefixes across paired browsers and the Home Screen app. Each browser must still be signed in.
3. Tap **Create shortcut on iPhone** to [open Apple's shortcut editor](https://support.apple.com/guide/shortcuts/open-create-and-run-a-shortcut-apda283236d7/ios). The tested shortcut is called **Open Studio URL**. Studio also calls it **Send to Studio**. Either name works. Turn on [Show in Share Sheet](https://support.apple.com/guide/shortcuts/run-a-shortcut-from-another-app-apd163eb9f95/ios) in Details and accept **URLs** and **Text**. In Portuguese, look for **Mostrar ao Compartilhar**.
4. Add the two actions below. You can leave **If there’s no input** on **Continue** or choose [Stop and Respond](https://support.apple.com/guide/shortcuts/apd8195f96d6/ios) with “No link received” to avoid opening an empty form. This setting only affects shares with no input.

| Action | Input |
| --- | --- |
| 1. Text | Paste the private prefix ending in `&url=`. Immediately after the equals sign, insert the blue **Shortcut Input** variable. Tap the variable, set [**Type** to **URL**](https://support.apple.com/guide/shortcuts/apda36b9018b/ios) and select **URL** under **Get**. |
| 2. Open URLs | Select the **Text** result from the first action. The action should read **Open Text**. |

Save the shortcut. The Text field should look like `https://<your-studio-host>:10000/#share=<private-marker>&url=` followed by the blue variable on the same line. Use **Copy prefix** to get your own address. Keep it private. There is no separate **Get URLs from Input** or **URL Encode** action.

**Fix an existing shortcut that opens an empty form.** Keep the address in Text through `&url=`. Delete the old blue token after it and insert a fresh Shortcut Input variable as above. Remove the old extraction and URL Encode actions. Share directly from the Instagram or Pinterest Share Sheet. If the shortcut stops before Safari opens, the source app has supplied no input.

Share a Reel or Pin via the iOS share sheet. Choose **Open Studio URL** or the name you gave the shortcut. If the action is hidden, look in **View More**. Studio fills the link and starts preparing the video as soon as it receives a recognized share. There is no clipboard step. If the browser loses its login, pair it again. For an unrecognized prefix, check the link before tapping **Import** and update your shortcut with **Copy prefix**.

Studio receives the link first. For a public MP4 it automatically imports the video on the PC and opens a muted inline preview with a thumbnail. Tap Play if your device blocks autoplay. A login-gated post opens as a link with the same editing options. Choose a saved video to enable playback and generation. Your previous batch stays separate until you add the clip. **Remove source** returns to that batch.

Use Character, Change outfit, Change background, Scene mode and Motion under the preview. **View prompt** lets you check the text before generating. Sharing never triggers a generation, paid analysis or Camera Room export. The Home Screen app and the PC can pick up the latest new share when you return to Character Lab. You can reopen the latest handoff on a paired phone by adding `#import` to your Studio address.

## Keep your iPhone paired across Studio restarts

On the PC, open **iPhone → Generate reusable code**. This signs out existing paired browsers. Save the code in a password manager while the dialog is open. Studio shows it only once. Open the displayed private address on your iPhone and paste the code into the pairing form. Keep it out of URLs and the shortcut prefix. Anyone with the code and access to the private address can use saved accounts and spend credits.

Studio automatically resumes private access on this PC and remembers up to six browsers. You can still pair another browser with a five-minute QR code. If you lose your code or a device, choose **Replace reusable code** to sign all browsers out and issue a new code. Choose **Revoke code and turn off access** to remove the code, sign out all browsers and stop automatic access.

## Add the Studio icon and turn on alerts

1. Open the private Studio home page in Safari and confirm that it shows the app. Use a regular tab. On iOS 17.2 or later, [installing from a signed-in page copies the session cookie](https://webkit.org/blog/14787/webkit-features-in-safari-17-2/). The icon opens the base address without a code in the URL. Deleting site data or revoking access requires pairing again.
2. Tap **Share → Add to Home Screen**, turn on **Open as Web App** if shown, then tap **Add**. If needed, expand the actions or tap **Edit Actions**. [Apple’s Home Screen guide](https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/ios) shows the options.
3. Launch the purple Studio icon. Tap the bell, **Enable notifications**, then **Allow**. Tap **Send a test** to check delivery. Use the same panel to turn off alerts. This requires an iPhone Home Screen web app with Apple Web Push support.

Alerts cover Studio generations, Camera Room exports started in Studio and shared video imports. They report completions and failures without sending your prompts or media. Windows protects subscription information and the server key in this PC’s local user profile. Replacing the access code or turning off private access revokes alerts for those sessions.

Keep Studio running on the PC and stay connected to Tailscale. While the phone sleeps, Studio can monitor up to 128 submitted jobs for up to two hours. Closing Studio on the PC ends monitoring for pending jobs. The system never resubmits a generation to get an alert. History belongs to the browser that started a job. Recent shares are accessible across paired devices.

## What happens to your clip

- Use videos you have permission to process. Studio looks for a public MP4 up to 100 MB without a social account login. If a post is restricted, stream-only or unavailable, choose a saved MP4 or MOV instead.
- Studio keeps up to five distinct shared videos on your PC for 24 hours. This includes a file selected in the shared-link fallback, up to 100 MB. It removes expired copies while running or when it next starts. Adding a file directly to the normal source area skips the shared inbox. Recent shares contains playable files only. Draft choices and notes stay in your browser.
- Studio keeps the cleaned post link in PC memory for up to 24 hours for both a successful download and a confirmed restricted link. Other failures expire after 15 minutes. Restarting Studio clears the links. Saved videos can still be opened from Recent shares until they expire.
- Studio checks timing locally. When motion changes stand out, tap a time to review it. Camera motion can affect those estimates. Existing batches keep their selections. Choose **Character** to pick a person and **Change background** to pick a scene.
- With **Reference AI → Analyze videos with Codex** enabled on the PC, imports from Shortcuts, Recent shares and direct uploads use the same four-frame analysis through the PC’s ChatGPT sign-in. This uses Codex plan allowance. If the check fails, enter the framing manually. The photo API is never a fallback.
- Check the result under **Camera & framing**. Tap **Camera angle** to change height, side tilt and distance for this clip. The center and neutral slider preserve the source view. **View prompt** shows how the settings affect the selected character, outfit and background.
- Generating a new video is a separate confirmation. Check the prompt, references and price in Playground.
