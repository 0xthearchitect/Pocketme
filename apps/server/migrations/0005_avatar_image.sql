-- Foto de avatar, a par da cor de 0004: a cor (e as iniciais) passam a ser o
-- fallback de quem não escolhe foto.
--
-- Guarda-se o data URI em TEXT, e não o ficheiro em disco nem um BLOB, porque
-- o cliente redimensiona a imagem para 256px antes de enviar: o que chega é
-- sempre pequeno, dispensa biblioteca de imagem no servidor e viaja no mesmo
-- JSON do resto do perfil — sem endpoint de binários nem ficheiros soltos para
-- o backup ter de acompanhar. docs/17_UI_UX.md.
ALTER TABLE users ADD COLUMN avatar_image TEXT;
