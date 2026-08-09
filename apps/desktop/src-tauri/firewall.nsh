; Windows firewall rules for Pocketme, applied by the NSIS installer.
;
; Why it's needed: the server runs as a child process (the sidecar), and the
; Windows firewall *silently* blocks inbound traffic to background processes —
; without even showing the "Allow access?" prompt. The result is that other
; devices on the LAN can't reach the server and name resolution never receives
; its queries. These rules settle it once, at install time, without the user
; having to touch the firewall by hand.
;
; Ports:
;   TCP 8722 — the server itself, reachable by IP or by name
;   UDP 5353 — mDNS  (the <x>.local name: Apple / mobile / Linux+Avahi)
;   UDP 5355 — LLMNR (the plain name: native to Windows)
;
; nsExec is best-effort: without elevation (a per-user install) netsh fails and
; is ignored, degrading without breaking the installation.

!macro NSIS_HOOK_POSTINSTALL
  nsExec::Exec 'netsh advfirewall firewall add rule name="Pocketme Server" dir=in action=allow protocol=TCP localport=8722'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Pocketme mDNS" dir=in action=allow protocol=UDP localport=5353'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Pocketme LLMNR" dir=in action=allow protocol=UDP localport=5355'
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Pocketme Server"'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Pocketme mDNS"'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Pocketme LLMNR"'
!macroend
