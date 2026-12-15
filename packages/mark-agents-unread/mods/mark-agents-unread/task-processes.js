// A Store PowerShell's children can be outside Core's terminal job. Only a single
// direct agent child of the reported shell is unambiguous. Never match by cwd.
export const isPowerShell = (name) => /^(?:pwsh|powershell)(?:\.exe)?$/i.test(name ?? "");

export async function windowsTaskChildren(roots, run) {
  const filter = [...roots].map(pid => `ParentProcessId = ${pid}`).join(" OR ");
  const args = ["-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference = 'Stop'; "
    + `ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_Process -Filter '${filter}' `
    + "-Property ProcessId,ParentProcessId,Name,CreationDate | ForEach-Object { "
    + "if ($_.CreationDate) { @{ pid = $_.ProcessId; parent = $_.ParentProcessId; name = $_.Name; "
    + "started = $_.CreationDate.ToUniversalTime().Ticks.ToString() } } })"];
  const children = new Map();
  try {
    const { code, stdout } = await run("powershell.exe", args, { timeout: 3500 });
    if (code != null && code !== 0) return children;
    for (const { pid, parent, name, started } of JSON.parse(stdout)) {
      const kind = /^omp\.exe$/i.test(name) ? "omp" : /^claude\.exe$/i.test(name) ? "claude" : null;
      if (!kind || !roots.has(parent) || !started || !Number.isSafeInteger(pid) || pid <= 0) continue;
      children.set(parent, children.has(parent) ? null : { kind, pid, started });
    }
  } catch { children.clear(); }
  return children;
}
