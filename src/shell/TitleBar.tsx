// Window drag strip. Native caption buttons (Min/Max/Close with Snap Layouts) are drawn by Electron's
// titleBarOverlay in the top-right 138x36 px; nothing interactive may sit under them.
export function TitleBar() {
  return <div className="oc-titlebar" aria-hidden />;
}
