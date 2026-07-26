-- Criar links públicos (quick-share) para fora do servidor deixa de vir
-- agarrado ao files:write e passa a ser uma capacidade própria: files:share.
--
-- Motivo: o quick-share é a única forma de servir um ficheiro a quem NÃO tem
-- conta (rota pública /s/:token/download), por isso expõe conteúdo para fora do
-- servidor. Não é o mesmo que "gerir os meus ficheiros" — um member com
-- files:write podia abrir um ficheiro ao exterior sem mais nada. Agora só o têm
-- por omissão o admin (via '*') e o moderator; a um member concede-se caso a
-- caso pelos overrides da secção de Segurança (user_permissions).
--
-- As rotas de quick-share (POST/GET/DELETE /files/:id/quick-share) passam a
-- exigir files:share (src/modules/files.ts); a modificação do item em si
-- continua a passar pelo canModify (dono ou files:manage).
INSERT INTO role_permissions (role_id, permission) VALUES
  ('role-moderator', 'files:share');
