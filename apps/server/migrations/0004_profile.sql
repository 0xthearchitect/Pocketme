-- Perfil de utilizador: cor do avatar (o avatar é iniciais + cor; sem upload
-- de ficheiro nesta fase). docs/14_Seguranca.md, docs/17_UI_UX.md.
ALTER TABLE users ADD COLUMN avatar_color TEXT;
