export function askRenameName(initialName: string): Promise<string | null> {
  return new Promise((resolve) => {
    const dot = initialName.lastIndexOf(".");
    const baseName = dot > 0 ? initialName.slice(0, dot) : initialName;
    const extension = dot > 0 ? initialName.slice(dot) : "";
    const dialog = document.createElement("dialog");
    dialog.className = "rename-dialog";
    dialog.innerHTML = `
      <form method="dialog">
        <h2>名前を変更</h2>
        <div class="rename-input-row"><input id="rename-input" type="text" value="${escapeHtml(baseName)}" autocomplete="off">${extension ? `<span class="rename-extension">${escapeHtml(extension)}</span>` : ""}</div>
        <div class="rename-actions">
          <button value="cancel" class="secondary">キャンセル</button>
          <button id="rename-submit" value="default" class="primary">変更</button>
        </div>
      </form>`;
    document.body.append(dialog);
    const input = dialog.querySelector<HTMLInputElement>("#rename-input");
    dialog.querySelector("form")?.addEventListener("submit", (event) => {
      const submitter = (event as SubmitEvent).submitter as HTMLButtonElement | null;
      dialog.returnValue = submitter?.value === "cancel" ? "cancel" : "default";
    });
    input?.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        dialog.returnValue = "default";
        dialog.close();
      } else if (event.key === "Escape") {
        event.preventDefault();
        dialog.returnValue = "cancel";
        dialog.close();
      }
    });
    dialog.addEventListener("close", () => {
      const confirmed = dialog.returnValue === "default";
      dialog.remove();
      resolve(confirmed ? input?.value ?? null : null);
    });
    dialog.showModal();
    input?.focus();
    input?.select();
  });
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[char] as string);
}
