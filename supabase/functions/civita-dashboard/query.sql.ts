// Consulta única, somente leitura, que monta todos os dados do dashboard da Civita Auxílio.
// Período: semana atual (segunda 00:00 até agora, horário de São Paulo) para Marketing e Roleta.
// Aba Vendas (vendedores e funil): mês corrente desde o dia 1 (pedido de 08/12/2026), em p.mes_ts.
// Regras (revisar quando chegarem as definições finais):
//   MQL marketing: regra v2 do formulário (carteira assinada + sequela permanente + causada pelo acidente + dificulta o trabalho);
//                  forms antigos sem essas perguntas: tem laudo. TROCAR pela regra do PDF quando chegar.
//   SQL (campo sql_vendas / funil.coleta): entrou na etapa "Coleta documentação".
//   Qualificação (funil.sql): entrou na etapa "Qualificação".
//   Roleta: roleta_pastas (1 linha por pasta paga) e roleta_giros (premiações), via roleta_sincronizar() no pg_cron.
//           Prêmio com pastas_minimas (ex.: Day off = 15) só sai a partir dessa qtd de pastas do vendedor na semana; peso = chance relativa.
//   Documento coletado: 1º arquivo de cada campo da pasta (deal_documentos_coletados, desde 16/12/2026), sem Kit Contratos / Documentos adicionais.
//   Pasta finalizada: os 8 grupos coletados. Pasta ofertada (antes "produzida"): entrou em "Ofertada ao escritório".
//   Pasta vendida/paga: pedido_itens com pago_em (origem_deal_id = negócio da Civita).
//   Marketing do mês (16/12/2026): mkt_mes / ads_mes repetem mkt / ads desde o dia 1 do mês (p.mes_ts, mesmo início de
//                    vendas_ini), com as mesmas regras. Uma passada só em hist / meta_leads / pag, separando semana e mês por filtro.
//   Comissão gerada (15/12/2026): soma dos repasses do CRM criados no mês (comissao_pasta_repasses: vendedor com faixa,
//                    capitão, craque, campanha, roleta), sem cancelados; antes era R$ 80 x pastas vendidas.
//                    O alerta de comissão gerada continua saindo com R$ 80 junto com cada pasta paga;
//                    comissão paga = comissao_pasta_titulos.pago_em (título pago ao vendedor).
export const QUERY = /* sql */ `
with p as (
  select (date_trunc('week', now() at time zone 'America/Sao_Paulo')) at time zone 'America/Sao_Paulo' ini_ts,
         (date_trunc('week', now() at time zone 'America/Sao_Paulo'))::date ini,
         (date_trunc('month', now() at time zone 'America/Sao_Paulo')) at time zone 'America/Sao_Paulo' mes_ts,
         (date_trunc('month', now() at time zone 'America/Sao_Paulo'))::date mes_ini,
         now() - interval '48 hours' alert_ts
), k as (
  select '1ae9d44a-5a9b-4c8b-b184-0f31e1ca3cfc'::uuid org,
         '7f4b74c8-7ed6-430b-86fd-08f34c55c057'::uuid coleta,
         '317b7841-c2ba-494b-b233-42b084e79a26'::uuid ofertada,
         'd10fcc62-53e5-4f05-873a-013f5a076ccd'::uuid qualif,
         array['3fc751c7-05f3-4c07-bbad-6ed585fc85aa','961c3e05-b496-4cbd-9812-6ea395cfb31c','42007ba7-2e85-48a8-84ad-6828fc34c272','d10fcc62-53e5-4f05-873a-013f5a076ccd']::uuid[] abertos
), cd as (
  select d.id, d.owner_id, d.stage_id, d.created_at, d.custom_data, d.lead_id
  from deals d, k
  where d.org_id = k.org and d.status is distinct from 'deleted' and d.merged_into_deal_id is null
), mq as (
  select cd.id, cd.owner_id, cd.created_at,
    case when cd.custom_data ? 'voce_ficou_com_alguma_sequela_ou_limitacao_permanente_mesmo_depois_de_terminar_a_recuperacao' then
      lower(btrim(rtrim(coalesce(cd.custom_data->>'na_epoca_do_acidente_ou_do_inicio_do_problema_qual_era_sua_situacao',''),'.'))) in ('empregado de empresa, com carteira assinada','empregado doméstico, com carteira assinada')
      and lower(btrim(rtrim(coalesce(cd.custom_data->>'voce_ficou_com_alguma_sequela_ou_limitacao_permanente_mesmo_depois_de_terminar_a_recuperacao',''),'.'))) = 'sim, já terminei a recuperação e continuo com a limitação'
      and lower(btrim(rtrim(coalesce(cd.custom_data->>'essa_sequela_foi_causada_pelo_acidente_que_voce_sofreu',''),'.'))) = 'sim'
      and lower(btrim(rtrim(coalesce(cd.custom_data->>'essa_sequela_dificulta_ou_exige_mais_esforco_para_realizar_o_trabalho_que_voce_fazia_na_epoca_do_acidente',''),'.'))) = 'sim'
    else lower(btrim(rtrim(coalesce(cd.custom_data->>'voce_ja_possui_laudo_medico_da_sequela',''),'.'))) = 'sim'
      or lower(btrim(rtrim(coalesce(cd.custom_data->>'lead_possui_exames',''),'.'))) = 'tenho' end mql
  from cd, p where cd.created_at >= least(p.ini_ts, p.mes_ts, p.alert_ts)
), ent as (
  select x.deal_id, x.stage_id, min(x.entered_at) em
  from deal_stage_log x, k
  where x.org_id = k.org and x.stage_id in (k.coleta, k.ofertada, k.qualif)
  group by 1, 2
), docs as (
  -- 16/12/2026: fonte trocada de pasta_doc_leituras (leitura por IA, que quase parou em 15/12) para o registro do CRM
  -- deal_documentos_coletados: 1º arquivo de cada campo da pasta. Nome do campo vem de coleta_config_documentos.
  select dc.deal_id,
         coalesce((select cfg.nome from coleta_config_documentos cfg where cfg.org_id = k.org and cfg.campo_crm = dc.campo order by cfg.ativo desc limit 1),
                  case dc.campo when 'relatorio_descritivo_dos_fatos' then 'Relatório descritivo dos fatos' when 'cat' then 'CAT'
                                when 'boletim_de_ocorrencia' then 'Boletim de ocorrência' else initcap(replace(dc.campo, '_', ' ')) end) grupo,
         dc.primeiro_em em
  from deal_documentos_coletados dc join cd on cd.id = dc.deal_id, k
  where dc.org_id = k.org and dc.campo not in ('kit_contratos','documentos_adicionais')
), docs1 as (
  select deal_id, min(em) primeiro from docs group by 1
), pf as (
  select deal_id, max(em) em from docs group by 1 having count(*) >= 8
), pag as (
  select pi.id, pi.origem_deal_id deal_id, pi.pago_em
  from pedido_itens pi join cd on cd.id = pi.origem_deal_id
  where pi.pago_em is not null
),
-- ===== Marketing (2 contas Meta da Civita, agrupado por criativo) =====
acc as (
  select id from org_ad_accounts
  where org_id = '08ae88ea-ca08-43fc-88f0-8c67b54783fd' and source = 'meta_ads'
    and ad_account_id in ('1125448719975468','1394629119102550')
), hist as (
  select x.* from marketing_ad_daily x
  where x.org_id = '08ae88ea-ca08-43fc-88f0-8c67b54783fd' and x.account_id in (select id from acc)
), adn as (
  select distinct on (ad_id) ad_id, btrim(ad_name) ad_name, lower(regexp_replace(btrim(ad_name), '\\s+', ' ', 'g')) n
  from hist order by ad_id, day desc
), meta_leads as (
  select cd.id, cd.created_at,
    coalesce((select a.n from adn a where a.ad_id = btrim(l.utm_content) limit 1),
             nullif(lower(regexp_replace(btrim(replace(coalesce(l.utm_content,''), '+', ' ')), '\\s+', ' ', 'g')), '')) n
  from cd join leads l on l.id = cd.lead_id
  where (lower(btrim(coalesce(l.utm_source,''))) ~ '^(fb|facebook|ig|instagram|meta|an|msg)([_.-].*)?$'
         and lower(btrim(coalesce(l.utm_medium,''))) not in ('social','bio','organic','organico','orgânico','link_in_bio')
         and lower(btrim(coalesce(l.utm_content,''))) <> 'link_in_bio')
     or coalesce(l.source,'') ilike '%lead form (meta)%'
), met2 as (
  -- semana (s) e mês (m) na mesma passada, desde o que começar antes (a semana pode começar no mês anterior)
  select a.n, bool_or(h.day >= p.ini) tem_s, bool_or(h.day >= p.mes_ini) tem_m,
    sum(h.spend) filter (where h.day >= p.ini) spend_s, sum(h.impressions) filter (where h.day >= p.ini) imp_s, sum(h.clicks) filter (where h.day >= p.ini) clk_s,
    sum(h.spend) filter (where h.day >= p.mes_ini) spend_m, sum(h.impressions) filter (where h.day >= p.mes_ini) imp_m, sum(h.clicks) filter (where h.day >= p.mes_ini) clk_m
  from hist h join adn a on a.ad_id = h.ad_id, p where h.day >= least(p.ini, p.mes_ini) group by 1
), crm2 as (
  select ml.n, count(*) filter (where ml.created_at >= p.ini_ts) leads_s, count(*) filter (where ml.created_at >= p.ini_ts and mq.mql) mql_s,
    count(*) filter (where ml.created_at >= p.mes_ts) leads_m, count(*) filter (where ml.created_at >= p.mes_ts and mq.mql) mql_m
  from meta_leads ml join mq on mq.id = ml.id, p where ml.created_at >= least(p.ini_ts, p.mes_ts) group by 1
), vend2 as (
  select ml.n, count(*) filter (where pag.pago_em >= p.ini_ts) vendidas_s, count(*) filter (where pag.pago_em >= p.mes_ts) vendidas_m
  from pag join meta_leads ml on ml.id = pag.deal_id, p where pag.pago_em >= least(p.ini_ts, p.mes_ts) group by 1
), met as (
  select n, spend_s spend, imp_s imp, clk_s clk from met2 where tem_s
), crm as (
  select n, leads_s leads, mql_s mql from crm2 where leads_s > 0
), vend as (
  select n, vendidas_s vendidas from vend2 where vendidas_s > 0
), ads as (
  select coalesce(met.n, crm.n, vend.n) n, coalesce(met.spend,0) spend, coalesce(met.imp,0) imp, coalesce(met.clk,0) clk,
    coalesce(crm.leads,0) leads, coalesce(crm.mql,0) mql, coalesce(vend.vendidas,0) vendidas
  from met full join crm on crm.n = met.n full join vend on vend.n = coalesce(met.n, crm.n)
), met_m as (
  select n, spend_m spend, imp_m imp, clk_m clk from met2 where tem_m
), crm_m as (
  select n, leads_m leads, mql_m mql from crm2 where leads_m > 0
), vend_m as (
  select n, vendidas_m vendidas from vend2 where vendidas_m > 0
), ads_m as (
  select coalesce(met_m.n, crm_m.n, vend_m.n) n, coalesce(met_m.spend,0) spend, coalesce(met_m.imp,0) imp, coalesce(met_m.clk,0) clk,
    coalesce(crm_m.leads,0) leads, coalesce(crm_m.mql,0) mql, coalesce(vend_m.vendidas,0) vendidas
  -- n nulo (lead sem anúncio identificado) casa com n nulo: uma linha só por anúncio, inclusive "(sem anúncio identificado)"
  from met_m full join crm_m on coalesce(crm_m.n, '~') = coalesce(met_m.n, '~')
  full join vend_m on coalesce(vend_m.n, '~') = coalesce(met_m.n, crm_m.n, '~')
),
-- ===== Vendedores =====
-- 14/12/2026: MQLs = leads criados no mês que passam na regra de MQL (mq), do dono atual; enviadas = 1ª entrada em
-- "Validação pasta" no mês (com perdidas, como em Squads); ofertadas = 1ª entrada em "Ofertada ao escritório" no mês.
-- enviadas_vendidas / ofertadas_vendidas = das enviadas / ofertadas no mês, as que já têm pedido pago (base da taxa ofertada → vendida, nunca passa de 100%).
sel as (
  select mq.owner_id uid, count(*) mqls
  from mq, p where mq.mql and mq.created_at >= p.mes_ts and mq.owner_id is not null group by 1
), sel_ev as (
  select c.owner_id uid,
    count(*) filter (where e.stage_id = k.coleta) sql_vendas,
    count(*) filter (where e.stage_id = k.ofertada) ofertadas,
    count(*) filter (where e.stage_id = k.ofertada and exists (select 1 from pag where pag.deal_id = e.deal_id)) ofertadas_vendidas
  from ent e join cd c on c.id = e.deal_id, p, k where e.em >= p.mes_ts group by 1
), sel_env as (
  select c.owner_id uid, count(*) enviadas,
    count(*) filter (where exists (select 1 from pag where pag.deal_id = e.deal_id)) enviadas_vendidas
  from (select h.deal_id, min(h.entered_at) em from deal_stage_history h, k
        where h.org_id = k.org and h.stage_id = '4e5aa8f1-6093-4e56-8524-dc101c62a2fc' group by 1) e
  join cd c on c.id = e.deal_id, p
  where e.em >= p.mes_ts group by 1
), sel_docs as (
  select c.owner_id uid, count(*) docs from docs d join cd c on c.id = d.deal_id, p where d.em >= p.mes_ts group by 1
), sel_pag as (
  select c.owner_id uid, count(*) vendidas from pag join cd c on c.id = pag.deal_id, p where pag.pago_em >= p.mes_ts group by 1
), sel_com as (
  -- comissão gerada no mês = repasses do CRM para a Civita (a roleta vem sem marca), menos cancelados e histórico
  select r.user_id uid, sum(r.valor) comissao
  from comissao_pasta_repasses r, k, p
  where r.created_at >= p.mes_ts and r.status not in ('cancelado','historico')
    and (r.marca_org_id = k.org or (r.marca_org_id is null and r.papel = 'roleta'))
  group by 1
), sel_uid as (
  select uid from sel union select uid from sel_ev union select uid from sel_env union select uid from sel_pag union select uid from sel_com
),
-- ===== Squads: equipes do programa vigente (ou do mais recente), contadas no mês corrente =====
-- 02/12/2026: o ranking soma o mês todo (novembro só a partir de 23/11, quando começaram as metas). O programa
-- só define as equipes, as pessoas e a meta por dia; o painel agrupa os dias por semana e calcula a meta do mês.
-- 11/12/2026: duas contagens. Enviadas = 1ª entrada do negócio na etapa "Validação pasta" (pipeline do programa),
-- contada no dia em que aconteceu e só se cair dentro do período. Aprovadas = das enviadas, as que chegaram a
-- "Ofertada ao escritório" (contam no mesmo dia da entrada em validação). Pasta perdida depois continua contando e
-- cliente da Apoio Justo também conta. Creditada ao dono atual do negócio. A meta (squads_equipes.meta_dia) vale
-- para as aprovadas.
-- Obs.: o relatório de squads do Vertto conta outra etapa ("Ofertada ao escritório", com reprovadas).
-- Docs = documentos coletados (1º arquivo de cada campo, deal_documentos_coletados) no período, creditados ao dono do negócio (só informativo).
-- Uma pessoa pode ter mais de um cadastro (squads_membros).
-- "materialized": calcula cada CTE uma vez só (sem isso o Postgres refazia a contagem para cada pessoa e dia, ~11 s).
sq_mes as (
  select greatest(date_trunc('month', now() at time zone 'America/Sao_Paulo')::date, date '2026-11-23') ini,
         (date_trunc('month', now() at time zone 'America/Sao_Paulo') + interval '1 month - 1 day')::date fim
), sq_prog as (
  select sp.id, sp.nome, j.ini inicio, j.fim, sp.dias_meta, sp.pipeline_id,
         j.ini::timestamp at time zone 'America/Sao_Paulo' ini_ts, (j.fim + 1)::timestamp at time zone 'America/Sao_Paulo' fim_ts
  from squads_programas sp, k, sq_mes j
  where sp.org_id = k.org
  order by ((now() at time zone 'America/Sao_Paulo')::date between sp.inicio and sp.fim) desc,
           (sp.inicio <= (now() at time zone 'America/Sao_Paulo')::date) desc,
           case when sp.inicio <= (now() at time zone 'America/Sao_Paulo')::date then sp.inicio end desc nulls last, sp.inicio
  limit 1
), sq_dias as materialized (
  select d::date dia from sq_prog, generate_series(sq_prog.inicio, sq_prog.fim, interval '1 day') d
), sq_pes as materialized (
  select pe.id, pe.equipe_id, pe.nome, pe.papel,
         (select array_agg(m.user_id) from squads_membros m where m.pessoa_id = pe.id) uids,
         (select m.user_id from squads_membros m where m.pessoa_id = pe.id order by m.created_at limit 1) uid
  from squads_pessoas pe join sq_prog sp on sp.id = pe.programa_id
), sq_arq as materialized (
  select c.owner_id uid, (d.em at time zone 'America/Sao_Paulo')::date dia, count(*) n
  from docs d join cd c on c.id = d.deal_id, sq_prog sp
  where d.em >= sp.ini_ts and d.em < sp.fim_ts
  group by 1, 2
), sq_pa as materialized (
  select pe.id pessoa_id, pe.equipe_id, (f.em at time zone 'America/Sao_Paulo')::date dia,
         exists (select 1 from deal_stage_history o, k where o.deal_id = d.id and o.stage_id = k.ofertada) aprovada
  from (select h.deal_id, min(h.entered_at) em
        from deal_stage_history h join stages s on s.id = h.stage_id, sq_prog sp, k
        where h.org_id = k.org and s.pipeline_id = sp.pipeline_id and s.name = 'Validação pasta'
        group by 1) f
  join sq_prog sp on f.em >= sp.ini_ts and f.em < sp.fim_ts
  join deals d on d.id = f.deal_id and d.deleted_at is null
  join squads_membros m on m.programa_id = sp.id and m.user_id = d.owner_id
  join sq_pes pe on pe.id = m.pessoa_id
),
-- ===== Vendedores (tabela da aba Vendas) =====
-- 15/12/2026: a tabela lista todas as pessoas do programa de squads vigente, mesmo zeradas, somando os cadastros
-- de cada pessoa (squads_membros). Quem não está nos squads só aparece se tiver enviada, ofertada ou vendida no mês.
sel_map as (
  -- cada cadastro (user_id) de uma pessoa do programa de squads vigente aponta para a pessoa
  select m.user_id uid, pe.id pid, pe.uid uid_principal from squads_membros m join sq_pes pe on pe.id = m.pessoa_id
), sel_lin as (
  select coalesce(sm.uid_principal, u.uid) uid, sm.pid is not null do_squad,
    coalesce(s.mqls,0) mqls, coalesce(e.sql_vendas,0) sql_vendas, coalesce(dc.docs,0) docs,
    coalesce(en.enviadas,0) enviadas, coalesce(en.enviadas_vendidas,0) enviadas_vendidas,
    coalesce(e.ofertadas,0) ofertadas, coalesce(e.ofertadas_vendidas,0) ofertadas_vendidas, coalesce(pg.vendidas,0) vendidas, coalesce(cm.comissao,0) comissao
  from (select uid from sel_uid union select uid from sel_map) u
  left join sel_map sm on sm.uid = u.uid
  left join sel s on s.uid = u.uid
  left join sel_ev e on e.uid = u.uid left join sel_env en on en.uid = u.uid left join sel_docs dc on dc.uid = u.uid
  left join sel_pag pg on pg.uid = u.uid left join sel_com cm on cm.uid = u.uid
  where u.uid is not null
), sellers as (
  select l.uid, pr.full_name nome, pr.avatar_url foto, sum(l.mqls)::int mqls, sum(l.sql_vendas)::int sql_vendas, sum(l.docs)::int docs,
    sum(l.enviadas)::int enviadas, sum(l.enviadas_vendidas)::int enviadas_vendidas, sum(l.ofertadas)::int ofertadas,
    sum(l.ofertadas_vendidas)::int ofertadas_vendidas, sum(l.vendidas)::int vendidas, sum(l.comissao) comissao
  from sel_lin l
  left join profiles pr on pr.user_id = l.uid
  group by l.uid, pr.full_name, pr.avatar_url
  having bool_or(l.do_squad) or sum(l.enviadas) + sum(l.ofertadas) + sum(l.vendidas) > 0 or sum(l.comissao) > 0
),
-- ===== Pódio do mês (mês corrente, horário de São Paulo) =====
-- Pastas vendidas = pedido_itens pagos no mês; comissão = repasses do CRM no mês (sel_com); produzidas = entraram em "Ofertada ao escritório" no mês.
pm as (
  select (date_trunc('month', now() at time zone 'America/Sao_Paulo')) at time zone 'America/Sao_Paulo' ini_ts
), podio_mes as (
  select x.uid, sum(x.prod) produzidas, sum(x.vend) vendidas
  from (select c.owner_id uid, 1 prod, 0 vend from ent e join cd c on c.id = e.deal_id, k, pm where e.stage_id = k.ofertada and e.em >= pm.ini_ts
        union all
        select c.owner_id, 0, 1 from pag join cd c on c.id = pag.deal_id, pm where pag.pago_em >= pm.ini_ts) x
  where x.uid is not null
  group by 1
),
-- ===== Roleta: tabelas roleta_pastas / roleta_giros (alimentadas por roleta_sincronizar via pg_cron) =====
giros as (
  select g.id, g.user_id uid, g.ultima_pasta_paga_em ts, g.premio_id, g.premio_nome, g.semana, g.numero, g.entregue
  from roleta_giros g, k where g.org_id = k.org
  order by g.ultima_pasta_paga_em desc nulls last limit 30
), rumo as (
  select rp.user_id uid, count(*) n
  from roleta_pastas rp, k, p
  where rp.org_id = k.org and rp.giro_id is null and rp.user_id is not null and rp.semana = p.ini
  group by 1
),
-- ===== Meta do dia (dia corrente, horário de São Paulo; sai no JSON como "campanha") =====
-- docs (15/12/2026): documentos coletados hoje, mesma regra do card "Docs coletados" (1º arquivo de cada grupo da pasta);
-- validação: pastas com a 1ª entrada em "Validação pasta" hoje (cp_hoje), sem reprovadas;
-- oferta: pastas com a 1ª entrada em "Ofertada ao escritório" hoje; pagas: pastas pagas hoje;
-- aceitas: das produzidas hoje, as ofertadas e aceitas pelo escritório hoje (vw_originacao_ofertas), sem ofertas canceladas.
cp_dia as (
  select (now() at time zone 'America/Sao_Paulo')::date dia,
         ((now() at time zone 'America/Sao_Paulo')::date)::timestamp at time zone 'America/Sao_Paulo' ini_ts
), cp_ent as materialized (
  select h.deal_id, h.stage_id, min(h.entered_at) em
  from deal_stage_history h, k
  where h.org_id = k.org and h.stage_id in ('4e5aa8f1-6093-4e56-8524-dc101c62a2fc'::uuid, k.ofertada)
  group by 1, 2
),
cp_hoje as materialized (
  select e.deal_id
  from cp_ent e join deals d on d.id = e.deal_id and d.deleted_at is null, cp_dia
  where e.stage_id = '4e5aa8f1-6093-4e56-8524-dc101c62a2fc' and e.em >= cp_dia.ini_ts
),
-- ===== Meta do mês (mês corrente, horário de São Paulo; mesmas regras da Meta do dia) =====
-- As metas começaram em 23/11/2026: novembro conta só a partir desse dia; os meses seguintes, desde o dia 1.
cm0 as (
  select greatest((date_trunc('month', now() at time zone 'America/Sao_Paulo'))::date, date '2026-11-23') ini
),
cm as (
  select ini, ini::timestamp at time zone 'America/Sao_Paulo' ini_ts from cm0
),
-- ===== Alertas (últimas 48h) =====
alertas as (
  select 'doc:'||d.deal_id||':'||d.grupo id, d.em ts, case when d.em = d1.primeiro then 'primeiro_doc' else 'doc' end tipo, c.owner_id uid, d.grupo detalhe, null::numeric valor
    from docs d join docs1 d1 on d1.deal_id = d.deal_id join cd c on c.id = d.deal_id, p where d.em >= p.alert_ts
  union all
  select 'mql:'||mq.id, mq.created_at, 'mql', mq.owner_id, null, null from mq, p where mq.mql and mq.created_at >= p.alert_ts
  union all
  select 'coleta:'||e.deal_id, e.em, 'coleta', c.owner_id, null, null from ent e join cd c on c.id = e.deal_id, p, k where e.stage_id = k.coleta and e.em >= p.alert_ts
  union all
  select 'finalizada:'||pf.deal_id, pf.em, 'finalizada', c.owner_id, null, null from pf join cd c on c.id = pf.deal_id, p where pf.em >= p.alert_ts
  union all
  select 'ofertada:'||e.deal_id, e.em, 'ofertada', c.owner_id, null, null from ent e join cd c on c.id = e.deal_id, p, k where e.stage_id = k.ofertada and e.em >= p.alert_ts
  union all
  -- 26/11/2026: o valor de venda da pasta não sai no JSON público (a tela só mostra "PASTA VENDIDA!").
  select 'paga:'||pag.id, pag.pago_em, 'paga', c.owner_id, null, null::numeric from pag join cd c on c.id = pag.deal_id, p where pag.pago_em >= p.alert_ts
  union all
  select 'comissao:'||pag.id, pag.pago_em, 'comissao', c.owner_id, null, 80::numeric from pag join cd c on c.id = pag.deal_id, p where pag.pago_em >= p.alert_ts
  union all
  select 'comissao_paga:'||t.id, t.pago_em, 'comissao_paga', t.user_id, null, t.valor
    from comissao_pasta_titulos t, p
    where t.pago_em >= p.alert_ts and exists (select 1 from comissao_pasta_repasses r join cd on cd.id = r.deal_id where r.titulo_id = t.id)
)
select json_build_object(
  'gerado_em', now(),
  'semana_ini', (select ini from p),
  'vendas_ini', (select mes_ini from p),
  'mkt', json_build_object(
    'spend', (select coalesce(sum(spend),0) from ads),
    'imp', (select coalesce(sum(imp),0) from ads),
    'clk', (select coalesce(sum(clk),0) from ads),
    'leads', (select count(*) from meta_leads, p where meta_leads.created_at >= p.ini_ts),
    'mql', (select count(*) from meta_leads ml join mq on mq.id = ml.id, p where ml.created_at >= p.ini_ts and mq.mql),
    'synced_at', (select max(synced_at) from hist)
  ),
  'ads', (select coalesce(json_agg(json_build_object(
      'nome', coalesce((select a.ad_name from adn a where a.n = ads.n limit 1), ads.n, '(sem anúncio identificado)'),
      'spend', round(ads.spend, 2), 'imp', ads.imp, 'clk', ads.clk, 'leads', ads.leads, 'mql', ads.mql, 'vendidas', ads.vendidas)
      order by ads.vendidas desc, ads.mql desc, ads.spend desc), '[]') from ads where ads.spend > 0 or ads.leads > 0 or ads.vendidas > 0),
  'mkt_mes', json_build_object(
    'spend', (select coalesce(sum(spend),0) from ads_m),
    'imp', (select coalesce(sum(imp),0) from ads_m),
    'clk', (select coalesce(sum(clk),0) from ads_m),
    'leads', (select count(*) from meta_leads, p where meta_leads.created_at >= p.mes_ts),
    'mql', (select count(*) from meta_leads ml join mq on mq.id = ml.id, p where ml.created_at >= p.mes_ts and mq.mql),
    'synced_at', (select max(synced_at) from hist)
  ),
  'ads_mes', (select coalesce(json_agg(json_build_object(
      'nome', coalesce((select a.ad_name from adn a where a.n = ads_m.n limit 1), ads_m.n, '(sem anúncio identificado)'),
      'spend', round(ads_m.spend, 2), 'imp', ads_m.imp, 'clk', ads_m.clk, 'leads', ads_m.leads, 'mql', ads_m.mql, 'vendidas', ads_m.vendidas)
      order by ads_m.vendidas desc, ads_m.mql desc, ads_m.spend desc, ads_m.n), '[]') from ads_m where ads_m.spend > 0 or ads_m.leads > 0 or ads_m.vendidas > 0),
  'funil', json_build_object(
    'leads', (select count(*) from cd, p where cd.created_at >= p.mes_ts),
    'mql', (select count(*) from mq, p where mq.mql and mq.created_at >= p.mes_ts),
    'sql', (select count(*) from ent, p, k where ent.stage_id = k.qualif and ent.em >= p.mes_ts),
    'coleta', (select count(*) from ent, p, k where ent.stage_id = k.coleta and ent.em >= p.mes_ts),
    'docs', (select count(*) from docs, p where docs.em >= p.mes_ts),
    'pastas_com_doc', (select count(*) from docs1, p where docs1.primeiro >= p.mes_ts),
    'finalizadas', (select count(*) from pf, p where pf.em >= p.mes_ts),
    'produzidas', (select count(*) from ent, p, k where ent.stage_id = k.ofertada and ent.em >= p.mes_ts),
    'enviadas', (select sum(enviadas) from sel_env),
    'pagas', (select count(*) from pag, p where pag.pago_em >= p.mes_ts),
    'em_producao', (select count(*) from cd, k where cd.stage_id = k.coleta)
  ),
  'vendedores', (select coalesce(json_agg(row_to_json(s) order by s.vendidas desc, s.ofertadas desc, s.enviadas desc, s.sql_vendas desc, s.mqls desc), '[]') from sellers s),
  'podio_mes', (select coalesce(json_agg(json_build_object('uid', m.uid, 'nome', pr.full_name, 'foto', pr.avatar_url, 'produzidas', m.produzidas,
                 'vendidas', m.vendidas, 'comissao', coalesce(sc.comissao, 0)) order by m.vendidas desc, m.produzidas desc, pr.full_name), '[]')
                from podio_mes m left join profiles pr on pr.user_id = m.uid left join sel_com sc on sc.uid = m.uid),
  'giros', (select coalesce(json_agg(json_build_object('id', g.id, 'uid', g.uid, 'ts', g.ts, 'premio_id', g.premio_id, 'premio', g.premio_nome,
              'semana', g.semana, 'numero', g.numero, 'entregue', g.entregue) order by g.ts desc nulls last), '[]') from giros g),
  'premios', (select coalesce(json_agg(json_build_object('id', c.id, 'nome', c.nome, 'peso', c.peso, 'min', c.pastas_minimas) order by c.ordem, c.nome), '[]')
              from roleta_premios_catalogo c, k where c.org_id = k.org and c.ativo),
  'rumo', (select coalesce(json_object_agg(uid, n), '{}') from rumo),
  'squads', json_build_object(
    'programa', (select json_build_object('nome', nome, 'inicio', inicio, 'fim', fim, 'dias_meta', dias_meta) from sq_prog),
    'dias', (select coalesce(json_agg(dia order by dia), '[]') from sq_dias),
    'equipes', (select coalesce(json_agg(json_build_object(
        'nome', e.nome, 'meta_dia', e.meta_dia,
        'meta_semana', e.meta_dia * sp.dias_meta,
        'por_dia', (select json_agg(json_build_object(
            'pastas', (select count(*) from sq_pa a where a.equipe_id = e.id and a.dia = sd.dia and a.aprovada),
            'enviadas', (select count(*) from sq_pa a where a.equipe_id = e.id and a.dia = sd.dia)) order by sd.dia) from sq_dias sd),
        'membros', (select coalesce(json_agg(json_build_object(
            'nome', pe.nome, 'papel', pe.papel, 'uid', pe.uid,
            'dias', (select json_agg((select count(*) from sq_pa a where a.pessoa_id = pe.id and a.dia = sd.dia and a.aprovada) order by sd.dia) from sq_dias sd),
            'env', (select json_agg((select count(*) from sq_pa a where a.pessoa_id = pe.id and a.dia = sd.dia) order by sd.dia) from sq_dias sd),
            'docs', coalesce((select sum(a.n) from sq_arq a where a.uid = any(pe.uids)), 0))
          order by case pe.papel when 'capitao' then 0 when 'craque' then 1 else 2 end, pe.nome), '[]')
          from sq_pes pe where pe.equipe_id = e.id))
        order by e.ordem, e.nome), '[]')
      from squads_equipes e join sq_prog sp on sp.id = e.programa_id)
  ),
  'campanha', json_build_object(
    'dia', (select dia from cp_dia),
    -- validação: tira só as pastas perdidas que nunca foram ofertadas (reprovadas); perdida depois da oferta continua contando
    'validacao', (select count(*) from cp_hoje h join deals d on d.id = h.deal_id and (d.status is distinct from 'lost' or exists (select 1 from cp_ent o, k where o.deal_id = d.id and o.stage_id = k.ofertada))),
    'oferta', (select count(*) from cp_ent e join deals d on d.id = e.deal_id and d.deleted_at is null, cp_dia, k
               where e.stage_id = k.ofertada and e.em >= cp_dia.ini_ts),
    'docs', (select count(*) from docs, cp_dia where docs.em >= cp_dia.ini_ts),
    'pagas', (select count(*) from pag, cp_dia where pag.pago_em >= cp_dia.ini_ts),
    'aceitas', (select count(distinct o.deal_id) from vw_originacao_ofertas o join cp_hoje h on h.deal_id = o.deal_id, cp_dia, k
                where o.marca_org_id = k.org and o.status <> 'cancelado'
                  and o.ofertada_em >= cp_dia.ini_ts and o.aceito_em >= cp_dia.ini_ts)
  ),
  'mes', json_build_object(
    'ini', (select ini from cm),
    'validacao', (select count(*) from cp_ent e join deals d on d.id = e.deal_id and d.deleted_at is null and (d.status is distinct from 'lost' or exists (select 1 from cp_ent o, k where o.deal_id = d.id and o.stage_id = k.ofertada)), cm
                  where e.stage_id = '4e5aa8f1-6093-4e56-8524-dc101c62a2fc' and e.em >= cm.ini_ts),
    'oferta', (select count(*) from cp_ent e join deals d on d.id = e.deal_id and d.deleted_at is null, cm, k
               where e.stage_id = k.ofertada and e.em >= cm.ini_ts),
    'docs', (select count(*) from docs, cm where docs.em >= cm.ini_ts),
    'pagas', (select count(*) from pag, cm where pag.pago_em >= cm.ini_ts)
  ),
  'alertas', (select coalesce(json_agg(json_build_object('id', a.id, 'ts', a.ts, 'tipo', a.tipo, 'uid', a.uid, 'detalhe', a.detalhe, 'valor', a.valor) order by a.ts desc), '[]')
              from (select * from alertas order by ts desc limit 60) a),
  'pessoas', (select coalesce(json_object_agg(pr.user_id, json_build_object('nome', pr.full_name, 'foto', pr.avatar_url)), '{}')
              from profiles pr where pr.user_id in (select uid from sellers union select uid from alertas union select uid from giros union select uid from rumo union select uid from sq_pes))
) as data
`;
