# Kill Task

**Adds a "Kill Task" item to the right-click menu of apps in the GNOME dock / dash.**

When an app hangs and won't close, right-click its icon and choose **Kill Task**. It force-kills (`SIGKILL`) the app and every process it started, with no password prompt, like *End task* on Windows.

How it finds everything the app started:

- the app's own systemd user scope (`app-…​.scope`), which holds its helpers, renderers and children, is killed with `systemctl --user kill`;
- plus the full process tree of the app's windows, for apps that don't run in their own scope.

It only ever touches your own user's per-app scopes and processes, never the session or gnome-shell itself.

## Requirements

- GNOME Shell 48, 49 or 50 (works with the stock dash and dock extensions that use GNOME's app menu)

## Install

```bash
git clone https://github.com/manor7777/killtask
cd killtask
make install
gnome-extensions enable killtask@manor7777.github.io
```

Log out and back in once: on Wayland, GNOME only discovers new extensions at login. For development, `make link` symlinks the checkout into your extensions folder instead.

> Killing an app loses anything it hadn't saved. That is the point, but use it on hung apps, not as a quit button.

## License

[MIT](LICENSE)
