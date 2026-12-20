# Slothy3270 Cloud Save Integration

The Games Corner portal now has an account-backed cloud-save API and a postMessage bridge. A game must explicitly integrate this protocol to sync its progress. The portal cannot read another website's private localStorage or internal game state.

## Browser game integration

Use the game's existing unique ID from the Games Corner library as `GAME_ID`. Add this code to a game you control:

```js
const GAME_ID = "REPLACE_WITH_THE_GAME_ID";
const pending = new Map();
let nextId = 0;

function cloudSave(action, data) {
  return new Promise((resolve, reject) => {
    const requestId = String(++nextId);
    const timeout = setTimeout(() => {
      pending.delete(requestId);
      reject(new Error("Cloud save timed out"));
    }, 10000);
    pending.set(requestId, { resolve, reject, timeout });
    window.parent.postMessage({
      type: "slothy-cloud-save",
      action,
      requestId,
      gameId: GAME_ID,
      ...(action === "save" ? { data } : {})
    }, "*");
  });
}

window.addEventListener("message", event => {
  if (event.source !== window.parent) return;
  const message = event.data;
  if (!message || !message.type?.startsWith("slothy-cloud-save:")) return;
  const item = pending.get(String(message.requestId || ""));
  if (!item) return;
  clearTimeout(item.timeout);
  pending.delete(String(message.requestId));
  if (message.error || message.ok === false) item.reject(new Error(message.error || "Cloud save failed"));
  else item.resolve(message);
});

// Load when the game starts:
async function loadCloudProgress() {
  const result = await cloudSave("load");
  return result.found ? result.data : null;
}

// Save whenever the game reaches a safe checkpoint:
async function saveCloudProgress(saveObject) {
  await cloudSave("save", saveObject);
}
```

Save data must be JSON-serializable and no larger than 100 KB per game. Only the signed-in Slothy3270 account can read or write its own save. The server validates the account session and game ID.

## Important limitation

Third-party games that do not include this integration will continue using their own save system. Their internal progress cannot be copied by the portal just because the player is signed in.
