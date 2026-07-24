; Regras de firewall do Windows para o Pocketme, aplicadas pelo instalador NSIS.
;
; Porque é preciso: o servidor corre como um processo filho (o sidecar
; pocketme-server.exe), e a Firewall do Windows bloqueia SILENCIOSAMENTE a
; entrada para processos de fundo — sem sequer mostrar o pop-up "Permitir
; acesso?". Resultado: outros dispositivos da LAN não chegam ao servidor, e a
; resolução por nome (mDNS/LLMNR) nunca recebe as perguntas. Estas regras
; resolvem-no de uma vez, na instalação, sem o utilizador ter de tocar na
; firewall à mão.
;
; Portas:
;   TCP 8722 — o próprio servidor (para qualquer dispositivo o alcançar por IP ou nome)
;   UDP 5353 — mDNS  (nome <x>.local: Apple / telemóvel / Linux+Avahi)
;   UDP 5355 — LLMNR (nome simples: Windows nativo)
;
; nsExec é best-effort: se não houver elevação (instalação por-utilizador) o
; netsh falha e é ignorado — degrada sem partir a instalação.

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
