-- A loja de Services abre limpa: nada pré-instalado. Uma versão anterior da
-- 0013 chegou a semear um Forgejo a correr ('svc-seed-forgejo'); numa BD que já
-- a tenha aplicado, essa instância fica lá. Esta migração remove-a, para tanto
-- uma BD nova como uma já migrada convergirem para "sem instâncias".
--
-- Forward-only, ao estilo do resto do core (não se edita histórico aplicado).
DELETE FROM services WHERE id = 'svc-seed-forgejo';
