# Media provider

```ts
interface MediaProvider {
	pickImage?(opts: { current?: { src: string; alt?: string } }): Promise<{ src; alt?; width?; height? } | null>;
	pickFile?(opts: { current?: string }): Promise<{ href; title? } | null>;
	pickImageLabel?: string; // default "Browse images…"
	pickFileLabel?: string; // default "Browse files…"
	upload?(file: File): Promise<{ src: string; alt?: string }>;
}
```

- **`pickImage`** opens first for a new image; the image dialog then opens with the picked image filled in, for its alt text (or to mark it decorative) and width. It also adds a "Browse images…" button to the dialog, and to row and column settings for a background image.
- **Edit…** in the image bar opens the image dialog, where **Browse images…** opens `pickImage` to choose a different file for the image.
- **`pickFile`** adds "Browse files…" to the link dialog.
- **`pickImageLabel`** and **`pickFileLabel`** rename those buttons to suit your pickers (for example "Choose a page…").
- **`upload`**:
  - lets you drop or paste image files into a column, uploading them and inserting them at the caret;
  - adds an upload field to the image dialog.
- **No provider.** The editor asks for a URL and alt text in an accessible dialog. A dropped or pasted image without `upload` opens that dialog instead.

The image dialog folds **Width**, **CSS classes** and **Inline style** into **Size and style**, open when editing an image that has any of them and closed for a new one (an error in a folded field opens it). CSS classes and Inline style show only the author's own: the classes and style the editor manages (the framework's alignment classes, the fluid image class, its own `bf-` markers, the width and height, and the margin an alignment adds) aren't listed and are kept as they are on save. They can't be typed in either: width, height and max-width go in Width, and float and the alignment classes are set with **Align** in the image bar. A class name with quotes, `<`, `>`, `=` or a backslash is refused, and so is style the browser can't read as `property: value` declarations. Taking out a margin the author typed brings back the one the alignment adds.

Change the provider at any time with `editor.setMediaProvider(provider)`.

Videos and other players don't need a provider: they come from sites on an allow-list. See [Videos and embeds](embeds.md).
