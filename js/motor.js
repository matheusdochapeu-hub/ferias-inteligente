/* =============================================================================
 * MOTOR DE CÁLCULO DE FÉRIAS E EMENDAS
 * -----------------------------------------------------------------------------
 * Independente de interface. Recebe:
 *   - enteId: "pmrp" | "usp" | "limeira"
 *   - cidade: (apenas USP) nome da cidade
 *   - diasFerias: 0 | 5 | 10 | 15 | 20 | 30
 *   - modo: "corridas" | "abonadas" | "abonadas_sem_doacao" | "doacao"
 * E produz uma lista ordenada (melhor -> pior) de sugestões.
 *
 * MODELO: cada "sugestão" representa UMA escolha isolada de quando tirar as
 * férias no ano. Portanto os limites anuais (6 abonadas/ano, doação a cada 3
 * meses) são do SERVIDOR ao longo do ano — como cada sugestão é um cenário
 * independente, aplicamos aqui apenas os limites que fazem sentido DENTRO de
 * uma única janela de férias:
 *   - Abonadas: no máximo 1 por mês-calendário (regra "1 por mês"), e no máximo
 *     o teto anual de 6 por janela (nunca atingido numa janela só).
 *   - Doação de sangue: no máximo 1 por janela (respeita o espaçamento de 3
 *     meses, já que uma janela de férias dura bem menos que isso).
 * A UI deixa claro que esses recursos são do saldo anual do servidor.
 *
 * Conceitos de dias:
 *   - "folga": fim de semana OU feriado cheio (não se trabalha).
 *   - "facultativo": ponto facultativo / ponte (não gasta nada; vira folga).
 *   - "meio": expediente de meio período (emenda parcial; conta meio dia).
 *   - "util": dia útil normal (só vira folga gastando férias/abonada/doação).
 * ===========================================================================*/

const Motor = (function () {
  const MS_DIA = 86400000;

  const getCalendarios = () => (typeof window !== "undefined" ? window.CALENDARIOS : globalThis.CALENDARIOS);
  const getAnoAtivo = () => (typeof window !== "undefined" ? window.ANO_ATIVO : globalThis.ANO_ATIVO);

  function parse(dataISO) {
    const [a, m, d] = dataISO.split("-").map(Number);
    return new Date(a, m - 1, d);
  }
  function iso(dt) {
    const a = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, "0");
    const d = String(dt.getDate()).padStart(2, "0");
    return `${a}-${m}-${d}`;
  }
  function addDias(dt, n) {
    // soma em dias de calendário, imune a horário de verão
    return new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + n);
  }
  function diffDias(a, b) {
    const a0 = new Date(a.getFullYear(), a.getMonth(), a.getDate());
    const b0 = new Date(b.getFullYear(), b.getMonth(), b.getDate());
    return Math.round((b0 - a0) / MS_DIA);
  }
  function ehFimDeSemana(dt) { const g = dt.getDay(); return g === 0 || g === 6; }

  const DIAS_SEMANA = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
  const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
  function fmt(dt) {
    const base = `${String(dt.getDate()).padStart(2, "0")}/${MESES[dt.getMonth()]}`;
    return dt.getFullYear() !== Number(getAnoAtivo()) ? `${base}/${dt.getFullYear()}` : base;
  }
  function fmtExt(dt) { return `${DIAS_SEMANA[dt.getDay()]}, ${fmt(dt)}`; }

  function prioridadeTipo(t) { return t === "feriado" ? 3 : t === "facultativo" ? 2 : t === "meio" ? 1 : 0; }

  /* Monta o mapa de dias especiais do ano para o ente/cidade selecionados.
   * Retorna { "AAAA-MM-DD": { nome, tipo, previsao } }. */
  function montarCalendario(enteId, cidade, calendariosDoc, anoAtivo) {
    const calendarios = calendariosDoc || getCalendarios();
    const ano = anoAtivo || getAnoAtivo();
    const C = calendarios[ano];
    const mapa = {};
    // >= na comparação: a ÚLTIMA fonte de mesma prioridade sobrescreve (permite
    // que a versão local/"previsão" prevaleça sobre a nacional genérica).
    const add = (lista) => (lista || []).forEach((e) => {
      const atual = mapa[e.data];
      const obj = { nome: e.nome, tipo: e.tipo, previsao: !!e.previsao };
      if (!atual || prioridadeTipo(e.tipo) > prioridadeTipo(atual.tipo)) {
        mapa[e.data] = obj;
      } else if (prioridadeTipo(e.tipo) === prioridadeTipo(atual.tipo)) {
        mapa[e.data] = obj; // mesma prioridade: fonte mais específica vence
      }
    });

    add(C.nacionais);
    add(C.nacionaisFacultativos);

    const ente = C.entes[enteId];
    if (enteId === "pmrp" || enteId === "limeira") {
      // municípios (RP e Limeira) seguem a mesma estrutura de dados
      add(ente.feriadosLocais);
      add(ente.estaduais);
      add(ente.facultativosLocais);
    } else if (enteId === "usp") {
      add(ente.estaduais);
      add(ente.facultativosGerais);
      if (cidade && ente.cidades[cidade]) add(ente.cidades[cidade]);
    }

    // Fronteira de ano (C2): reconhecer dias adjacentes em dez/(ano-1) e jan/(ano+1)
    const anoNum = Number(ano);
    mapa[`${anoNum + 1}-01-01`] = { nome: "Confraternização Universal", tipo: "feriado" };
    if (enteId === "usp") {
      mapa[`${anoNum - 1}-12-31`] = { nome: "Recesso de fim de ano (USP)", tipo: "feriado" };
    } else {
      mapa[`${anoNum - 1}-12-31`] = { nome: "Véspera de Ano-Novo (ponto facultativo)", tipo: "facultativo" };
    }

    return mapa;
  }

  /* Classifica um dia: "folga" | "facultativo" | "meio" | "util". */
  function classificar(dt, mapa) {
    const esp = mapa[iso(dt)];
    if (esp) {
      if (esp.tipo === "feriado") return { estado: "folga", motivo: esp.nome, ehFeriado: true };
      if (esp.tipo === "facultativo") return { estado: "facultativo", motivo: esp.nome, ehFacultativo: true };
      if (esp.tipo === "meio") return { estado: "meio", motivo: esp.nome, ehMeio: true };
    }
    if (ehFimDeSemana(dt)) return { estado: "folga", motivo: "Fim de semana" };
    return { estado: "util", motivo: "Dia útil" };
  }

  // Um dia "não exige trabalho" se é folga OU ponto facultativo (ponte).
  function ehLivre(dt, mapa) {
    const c = classificar(dt, mapa);
    return c.estado === "folga" || c.estado === "facultativo";
  }

  /* Verifica se o período de férias sobrepõe qualquer dia de recesso institucional. */
  function sobrepoeRecesso(ini, fim, mapa) {
    for (let dt = new Date(ini); dt <= fim; dt = addDias(dt, 1)) {
      const esp = mapa[iso(dt)];
      if (esp && esp.nome && esp.nome.toLowerCase().includes("recesso")) return true;
    }
    return false;
  }

  /* Verifica se o fim das férias cai num sábado ou domingo que antecede imediatamente
   * uma folga (recesso, feriado ou ponto facultativo na segunda-feira subsequente).
   * O servidor já não trabalharia nesse fim de semana; gastar dias de férias
   * no sábado/domingo que antecede o recesso/feriado é desperdício. */
  function ehFimDeSemanaPreFolga(fim, mapa) {
    if (!ehFimDeSemana(fim)) return false;
    const dSeguinte = addDias(fim, fim.getDay() === 6 ? 2 : 1);
    return ehLivre(dSeguinte, mapa);
  }

  /* Verifica se um dia é feriado ou ponto facultativo no mapa. */
  function ehFeriadoOuFacultativo(dt, mapa) {
    const esp = mapa[iso(dt)];
    return !!(esp && (esp.tipo === "feriado" || esp.tipo === "facultativo"));
  }

  /* Config de recursos por modo. */
  /* Config de recursos por modo. usarDiasEspeciais é controlado SEPARADAMENTE
   * (ligado quando o usuário informa banco de horas / folgas TRE disponíveis),
   * então vale para QUALQUER modo — por isso não aparece aqui. */
  function configModo(modo) {
    switch (modo) {
      case "corridas":            return { usarAbonadas: false, usarDoacao: false };
      case "abonadas":            return { usarAbonadas: true,  usarDoacao: true };
      case "abonadas_sem_doacao": return { usarAbonadas: true,  usarDoacao: false };
      case "doacao":              return { usarAbonadas: false, usarDoacao: true };
      default:                    return { usarAbonadas: false, usarDoacao: false };
    }
  }

  /* Avalia iniciar as férias numa data. Férias são dias CORRIDOS de calendário.
   * Expande o bloco de descanso incorporando folgas E pontos facultativos
   * colados nas pontas (facultativo não custa nada). */
  function avaliarInicio(inicio, diasFerias, mapa, modo, restricoes) {
    const r = restricoes || {};
    const cfg = configModo(modo);
    // Dias especiais (banco de horas / folgas TRE): só entram se o usuário
    // informou um saldo disponível. Têm prioridade sobre abonada/doação.
    cfg.usarDiasEspeciais = (r.diasEspeciaisDisponiveis || 0) > 0;

    // Caso "só folgas especiais" (0 dias de férias): não há bloco de férias; a
    // folga é montada SOMENTE com dias especiais colados a FDS/feriados. Nesse
    // modo, abonada e doação NÃO são usadas (requisito: montar só com banco/TRE).
    const semFerias = diasFerias <= 0;
    if (semFerias) { cfg.usarAbonadas = false; cfg.usarDoacao = false; }

    const fimFerias = addDias(inicio, diasFerias - 1);

    const res = {
      modo,
      inicioFerias: new Date(inicio),
      fimFerias: semFerias ? new Date(inicio) : new Date(fimFerias),
      diasFerias: Math.max(0, diasFerias),
      blocoInicio: new Date(inicio),
      blocoFim: semFerias ? new Date(inicio) : new Date(fimFerias),
      abonadas: [],
      doacoes: [],
      diasEspeciais: [],
      meiosPeriodo: [],
      detalhesEmenda: [],
      feriadosDesperdicados: 0,
      semFerias: semFerias
    };

    // Feriados cheios que caíram em dia útil DENTRO das férias (desperdício real).
    // No modo "só folgas especiais" não há férias, então não há desperdício.
    if (!semFerias) {
      for (let d = new Date(inicio); d <= fimFerias; d = addDias(d, 1)) {
        const c = classificar(d, mapa);
        if (c.estado === "folga" && (!ehFimDeSemana(d) || c.ehFeriado)) res.feriadosDesperdicados++;
      }
    }

    // No modo só-folgas, ANCORA o 1º dia especial no próprio dia de início (que
    // é sempre um dia útil). Sem isso, o dia de início ficaria como um "buraco"
    // de trabalho dentro do bloco. Se não houver saldo, não há o que montar.
    if (semFerias) {
      if (!cfg.usarDiasEspeciais) { res.totalDescanso = 0; res.pontuacao = -1e9; return res; }
      // A âncora é sempre um dia de início candidato de `calcular`, que já pula
      // folgas/facultativos (e todo FDS é "folga"), então `inicio` é dia de
      // semana. Guardamos explicitamente: banco de horas / TRE só em seg–sex.
      if (ehFimDeSemana(inicio)) { res.totalDescanso = 0; res.pontuacao = -1e9; return res; }
      res.diasEspeciais.push({ dt: new Date(inicio), motivo: "Folga (banco de horas / TRE)", _ancora: true });
    }

    // Expande as pontas por dias "livres" (folga + facultativo).
    expandirLivres(res, mapa);

    // Aplica recursos (dias especiais / abonada / doação) para furar dias úteis.
    if (cfg.usarAbonadas || cfg.usarDoacao || cfg.usarDiasEspeciais) {
      aplicarRecursos(res, mapa, cfg, r);
    }

    // Registra as emendas do bloco inteiro APÓS expandir e aplicar recursos (C1, A2)
    registrarEmendasBloco(res, mapa);

    res.totalDescanso = diffDias(res.blocoInicio, res.blocoFim) + 1;
    res.totalAbonadas = res.abonadas.length;
    res.totalDoacoes = res.doacoes.length;
    res.totalDiasEspeciais = res.diasEspeciais.length;
    res.pontuacao = pontuar(res, mapa);
    return res;
  }

  /* Estende blocoInicio/blocoFim enquanto os vizinhos forem dias livres. */
  function expandirLivres(res, mapa) {
    let cursor = addDias(res.blocoFim, 1);
    while (ehLivre(cursor, mapa)) { res.blocoFim = new Date(cursor); cursor = addDias(cursor, 1); }
    cursor = addDias(res.blocoInicio, -1);
    while (ehLivre(cursor, mapa)) { res.blocoInicio = new Date(cursor); cursor = addDias(cursor, -1); }
  }

  function registrarEmendasBloco(res, mapa) {
    res.detalhesEmenda = [];
    res.meiosPeriodo = [];
    for (let d = new Date(res.blocoInicio); d <= res.blocoFim; d = addDias(d, 1)) {
      const dentroFerias = !res.semFerias && d >= res.inicioFerias && d <= res.fimFerias;
      if (dentroFerias || ehFimDeSemana(d)) continue;
      const c = classificar(d, mapa);
      if (c.estado === "folga" || c.estado === "facultativo") {
        res.detalhesEmenda.push({ dt: new Date(d), motivo: c.motivo });
      }
    }
    // Aviso de meio período só quando imediatamente colado à borda do bloco final (A2)
    for (const borda of [addDias(res.blocoInicio, -1), addDias(res.blocoFim, 1)]) {
      const cb = classificar(borda, mapa);
      if (cb.estado === "meio") res.meiosPeriodo.push({ dt: new Date(borda), motivo: cb.motivo });
    }
  }

  /* Usa abonadas e/ou doação para "comprar" dias ÚTEIS nas pontas do bloco e
   * grudar mais descanso. Explora AS DUAS pontas, compartilhando o saldo:
   *   - Abonadas: 1 por mês-calendário (contador por "AAAA-MM").
   *   - Doação de sangue: 1 por janela.
   * Um dia útil só é comprado se a compra levar a um ganho real de folga, isto
   * é, se a extensão (contando este dia e os já comprados nesta ponta) alcançar
   * um dia livre (fim de semana / feriado / ponto facultativo).
   * Como as pontas podem estar em meses diferentes, é possível usar duas
   * abonadas (uma em cada mês) numa mesma janela de férias. */
  function aplicarRecursos(res, mapa, cfg, restricoes) {
    const abonadasPorMes = {}; // "AAAA-MM" -> qtd de abonadas já usadas NESTE período
    const mesesJaUsados = restricoes.mesesAbonadaUsados || new Set(); // de outro período do plano
    const doacoesPlano = restricoes.doacoesUsadas || []; // Date[] já marcadas no plano
    const DIST_DOACAO_DIAS = 90; // doação de sangue: 1 a cada ~3 meses

    // Regras de abonada do ente (parametrizadas em data/entes.json):
    //   maxPorMes        -> teto normal por mês-calendário (ex.: 1)
    //   tetoAno          -> teto por janela/ano (ex.: 6 na USP/PMRP, 12 em Limeira)
    //   mesesDuplosNoAno -> quantos meses no ano podem ter 2 abonadas (Limeira = 1)
    // A cota de "mês duplo" NÃO vale quando as férias são fracionadas (restricoes.fracionado).
    const regras = restricoes.regrasAbonada || { maxPorMes: 1, tetoAno: 6, mesesDuplosNoAno: 0 };
    const permiteMesDuplo = !restricoes.fracionado && (regras.mesesDuplosNoAno || 0) > 0;
    let mesesDuplosRestantes = permiteMesDuplo ? regras.mesesDuplosNoAno : 0;

    // Dias especiais (banco de horas / folgas TRE): saldo que o usuário informou.
    // Sem teto do app — usa no máximo o que o usuário disse ter. Têm PRIORIDADE
    // sobre abonada e doação ao furar dias úteis (ver reservar()).
    // Desconta dias especiais já pré-alocados (ex.: a âncora do modo só-folgas).
    const especiaisJaUsados = (res.diasEspeciais || []).length;
    let diasEspeciaisRestantes = cfg.usarDiasEspeciais
      ? Math.max(0, (restricoes.diasEspeciaisDisponiveis || 0) - especiaisJaUsados)
      : 0;
    // Se já há âncora (modo só-folgas), incorpora-a ao bloco antes de expandir.
    if (especiaisJaUsados > 0) recomputarBloco(res, mapa);

    function abonadasNoMes(mesKey) { return abonadasPorMes[mesKey] || 0; }

    // doação só é permitida se estiver a >=90 dias de qualquer doação já no plano
    function doacaoPermitida(dia) {
      return doacoesPlano.every((d) => Math.abs(diffDias(d, dia)) >= DIST_DOACAO_DIAS);
    }

    // Pode reservar uma abonada neste mês?
    //  - respeita o teto do ano (res.abonadas.length < tetoAno);
    //  - o mês não pode ter sido usado em outro período do plano;
    //  - normalmente 1/mês (maxPorMes); mas, se o ente tem cota de "mês duplo"
    //    disponível, permite a 2ª abonada do mês consumindo essa cota.
    function podeAbonarNoMes(mesKey) {
      if (res.abonadas.length >= regras.tetoAno) return false;
      if (mesesJaUsados.has(mesKey)) return false;
      const atual = abonadasNoMes(mesKey);
      if (atual < regras.maxPorMes) return true;              // dentro do limite normal
      if (atual === regras.maxPorMes && mesesDuplosRestantes > 0) return "duplo"; // usa cota de mês duplo
      return false;
    }

    // tenta reservar um recurso para "comprar" o dia útil ou de meio período.
    // PRIORIDADE: dias especiais (banco/TRE) -> abonada -> doação.
    function reservar(dia) {
      if (dia.getFullYear() !== Number(getAnoAtivo())) return null; // não gastar cota de outro ano (C2)
      // 1º) dia especial (banco de horas / folga TRE): preferência máxima.
      // Banco de horas / folgas TRE SÓ podem ser usados em dias de semana
      // (segunda a sexta) — nunca em sábado/domingo. Trava explícita: os
      // chamadores já só passam dias "util"/"meio" (que excluem FDS), mas garantimos
      // aqui para que a invariante não dependa de quem chama.
      if (cfg.usarDiasEspeciais && diasEspeciaisRestantes > 0 && !ehFimDeSemana(dia)) {
        diasEspeciaisRestantes--;
        res.diasEspeciais.push({ dt: new Date(dia), motivo: "Folga (banco de horas / TRE)" });
        return "especial";
      }
      const mesKey = iso(dia).slice(0, 7);
      const pode = cfg.usarAbonadas && podeAbonarNoMes(mesKey);
      if (pode) {
        const usouDuplo = pode === "duplo";
        if (usouDuplo) mesesDuplosRestantes--; // consome a cota de mês duplo
        abonadasPorMes[mesKey] = abonadasNoMes(mesKey) + 1;
        // _duplo marca que esta abonada consumiu a cota de mês duplo, para que
        // desfazer() possa devolvê-la caso a compra da ponte seja revertida.
        res.abonadas.push({ dt: new Date(dia), motivo: "Abonada (ponte)", _duplo: usouDuplo });
        return "abonada";
      }
      // doação: 1 por período e respeitando 3 meses de distância das do plano
      if (cfg.usarDoacao && res.doacoes.length < 1 && doacaoPermitida(dia)) {
        res.doacoes.push({ dt: new Date(dia), motivo: "Doação de sangue (ponte)" });
        return "doacao";
      }
      return null;
    }

    function tentar(direcao) {
      // Caminha a partir da ponta somando dias úteis / meio período "candidatos" a compra.
      // Quando encontra um dia livre, confirma a compra de todos os candidatos
      // acumulados até ali (ponte fechada) e segue incorporando os livres.
      let cursor = direcao === 1 ? addDias(res.blocoFim, 1) : addDias(res.blocoInicio, -1);
      let candidatos = [];        // dias úteis/meios ainda não confirmados nesta ponta
      const MAX_UTEIS_PONTE = 3;  // limite de dias úteis "furados" por ponte

      while (true) {
        const c = classificar(cursor, mapa);

        // A2: permite comprar dias "util" e "meio" (como Quarta de Cinzas) com recursos
        if (c.estado === "util" || c.estado === "meio") {
          if (candidatos.length >= MAX_UTEIS_PONTE) break;
          candidatos.push(new Date(cursor));
          cursor = addDias(cursor, direcao);
          continue;
        }

        if (c.estado === "folga" || c.estado === "facultativo") {
          // Dia livre: fecha a ponte. Tenta comprar todos os candidatos pendentes.
          if (candidatos.length) {
            const reservasFeitas = [];
            let ok = true;
            for (const dia of candidatos) {
              const tipo = reservar(dia);
              if (!tipo) { ok = false; break; }
              reservasFeitas.push({ dia, tipo });
            }
            if (!ok) {
              // não deu para comprar todos -> desfaz e encerra esta ponta
              desfazer(reservasFeitas, abonadasPorMes);
              break;
            }
            // M1: Distinguir emenda em feriado/facultativo de conexão com FDS comum
            const proximoLivre = classificar(cursor, mapa);
            const ehFeriadoPonte = (proximoLivre.estado === "folga" && !ehFimDeSemana(cursor)) || proximoLivre.estado === "facultativo";
            reservasFeitas.forEach(({ dia, tipo }) => {
              if (tipo === "abonada") {
                const ab = res.abonadas.find((a) => +a.dt === +dia);
                if (ab) ab.motivo = ehFeriadoPonte ? "Abonada (emenda de feriado)" : "Abonada (ponte fim de semana)";
              } else if (tipo === "doacao") {
                const dc = res.doacoes.find((d) => +d.dt === +dia);
                if (dc) dc.motivo = ehFeriadoPonte ? "Doação de sangue (emenda de feriado)" : "Doação de sangue (ponte fim de semana)";
              }
            });
            candidatos = []; // confirmados; continuam contando como parte do bloco
          }
          // incorpora o dia livre e segue (pode haver mais pontes adiante)
          if (direcao === 1) res.blocoFim = new Date(cursor);
          else res.blocoInicio = new Date(cursor);
          cursor = addDias(cursor, direcao);
          continue;
        }

        break; // qualquer outro caso encerra
      }

      // Após o loop, estende o bloco por sobre os dias comprados + livres,
      // garantindo que blocoFim/blocoInicio reflitam todos os dias já cobertos.
      recomputarBloco(res, mapa);
    }

    function desfazer(reservas) {
      reservas.forEach(({ dia, tipo }) => {
        if (tipo === "especial") {
          diasEspeciaisRestantes++; // devolve a cota de dia especial
          res.diasEspeciais = res.diasEspeciais.filter((a) => +a.dt !== +dia);
        } else if (tipo === "abonada") {
          const mesKey = iso(dia).slice(0, 7);
          abonadasPorMes[mesKey] = Math.max(0, abonadasNoMes(mesKey) - 1);
          // se esta abonada havia consumido a cota de mês duplo, devolve a cota
          const removida = res.abonadas.find((a) => +a.dt === +dia);
          if (removida && removida._duplo) mesesDuplosRestantes++;
          res.abonadas = res.abonadas.filter((a) => +a.dt !== +dia);
        } else if (tipo === "doacao") {
          res.doacoes = res.doacoes.filter((a) => +a.dt !== +dia);
        }
      });
    }

    tentar(1);
    tentar(-1);

    // ---- Captura de FERIADO/FACULTATIVO "ilha" próximo ----
    // Além das pontes coladas, olha mais longe (até alguns dias úteis) buscando
    // um FERIADO ou PONTO FACULTATIVO separado do bloco por dias úteis. Se der
    // para "pagar" esses dias úteis com os recursos disponíveis (abonada: 1/mês;
    // doação: 1/janela) E o ganho de dias livres capturados (o feriado + fins de
    // semana ao redor) compensar o custo, estende o bloco até lá.
    capturarIlha(1);
    capturarIlha(-1);

    function capturarIlha(direcao) {
      const MAX_ALCANCE = 4; // até 4 dias úteis entre o bloco e a ilha
      let cursor = direcao === 1 ? addDias(res.blocoFim, 1) : addDias(res.blocoInicio, -1);
      const uteis = [];
      // acumula dias úteis/meios consecutivos; para ao encontrar o 1º dia livre (a ilha)
      for (let i = 0; i < MAX_ALCANCE; i++) {
        const c = classificar(cursor, mapa);
        if (c.estado === "util" || c.estado === "meio") { uteis.push(new Date(cursor)); cursor = addDias(cursor, direcao); }
        else break;
      }
      if (!uteis.length) return;
      const cIlha = classificar(cursor, mapa);
      // a ilha precisa começar com FERIADO ou FACULTATIVO em dia de semana
      // (um simples fim de semana já teria sido pego por expandirLivres/tentar)
      if (!(cIlha.estado === "folga" || cIlha.estado === "facultativo") || ehFimDeSemana(cursor)) return;

      // mede o ganho de dias LIVRES contíguos a partir da ilha (feriado + FDS/pontes)
      let ganho = 0;
      let p = new Date(cursor);
      while (ehLivre(p, mapa)) { ganho++; p = addDias(p, direcao); }
      // custo = dias úteis a comprar; só vale se ganho de folga > custo de recursos
      if (ganho <= uteis.length) return;

      // tenta reservar recursos para TODOS os dias úteis intermediários
      const reservasFeitas = [];
      let ok = true;
      for (const dia of uteis) {
        const tipo = reservar(dia);
        if (!tipo) { ok = false; break; }
        reservasFeitas.push({ dia, tipo });
      }
      if (!ok) { desfazer(reservasFeitas); return; } // não deu p/ pagar a ponte: aborta
      // sucesso: incorpora os dias comprados + a ilha livre
      recomputarBloco(res, mapa);
    }

    // ---- Abonadas "de ponta" avulsas ----
    // Mesmo sem uma ponte a fechar, uma abonada colada no 1º dia útil de uma
    // ponta já é um dia de folga — e, se o dia seguinte for livre (fim de
    // semana/feriado), "puxa" esse descanso também. Como a regra é 1 abonada por
    // mês, tentamos colar UMA abonada em CADA ponta (início e fim). Quando as
    // férias cruzam a virada de mês, as pontas caem em meses diferentes e cabem
    // as duas abonadas — rendendo tipicamente +2 (ou mais) dias de descanso.

    // ---- Dias especiais "de ponta" (PRIORIDADE sobre abonada/doação) ----
    // Rodam ANTES das abonadas de ponta: o saldo de banco de horas / TRE é
    // consumido primeiro para esticar o bloco. Cola em ambas as pontas enquanto
    // houver saldo, dia útil e ganho líquido de descanso.
    if (cfg.usarDiasEspeciais) {
      colarDiasEspeciaisNaPonta(1);
      colarDiasEspeciaisNaPonta(-1);
    }

    if (cfg.usarAbonadas) {
      // depois do fim: avança colando abonadas enquanto o próximo dia for útil,
      // houver abonada disponível no mês e isso resultar em ganho de folga.
      colarAbonadasNaPonta(1);
      colarAbonadasNaPonta(-1);
    }

    // Cola dias especiais no 1º dia útil de uma ponta enquanto houver saldo e
    // ganho líquido de descanso. Diferente da abonada, NÃO tem limite por mês
    // nem teto anual — só o saldo informado pelo usuário. Pode furar pontes de
    // mais de um dia útil (consome 1 dia especial por dia útil).
    function colarDiasEspeciaisNaPonta(direcao) {
      const MAX = 30; // sem limitação arbitrária de 6 por ponta (A6)
      for (let i = 0; i < MAX; i++) {
        if (diasEspeciaisRestantes <= 0) break;
        const alvo = direcao === 1 ? addDias(res.blocoFim, 1) : addDias(res.blocoInicio, -1);
        const c = classificar(alvo, mapa);
        // ponta já livre: recomputarBloco já cobriu. Além disso, banco/TRE só
        // em dia de semana (estado "util" e "meio" já excluem FDS; redundância defensiva).
        if ((c.estado !== "util" && c.estado !== "meio") || ehFimDeSemana(alvo)) break;

        const descAntes = diffDias(res.blocoInicio, res.blocoFim) + 1;
        const salvoIni = new Date(res.blocoInicio), salvoFim = new Date(res.blocoFim);
        diasEspeciaisRestantes--;
        const marca = { dt: new Date(alvo), motivo: "Folga (banco de horas / TRE)" };
        res.diasEspeciais.push(marca);
        if (direcao === 1) res.blocoFim = new Date(alvo);
        else res.blocoInicio = new Date(alvo);
        recomputarBloco(res, mapa);
        const descDepois = diffDias(res.blocoInicio, res.blocoFim) + 1;

        if (descDepois - descAntes < 1) {
          // sem ganho real -> desfaz e encerra esta ponta (devolve a cota)
          diasEspeciaisRestantes++;
          res.diasEspeciais = res.diasEspeciais.filter((a) => a !== marca);
          res.blocoInicio = salvoIni; res.blocoFim = salvoFim;
          break;
        }
      }
    }

    // IMPORTANTE (prioridade): esta função roda DEPOIS de `tentar` (pontes) e
    // `capturarIlha` (ilhas de feriado). Logo, se a abonada de um mês já foi
    // gasta para EMENDAR um feriado/ponte, o teste `abonadasNoMes(mesKey) < 1`
    // impede que uma segunda abonada do mesmo mês seja usada aqui. Ou seja: a
    // abonada só é colada na ponta como dia avulso quando NÃO foi necessária
    // para uma emenda naquele mês.
    function colarAbonadasNaPonta(direcao) {
      const MAX = 2; // no máx. 2 compras por direção (ex.: furar 1 ponte curta)
      for (let i = 0; i < MAX; i++) {
        const alvo = direcao === 1 ? addDias(res.blocoFim, 1) : addDias(res.blocoInicio, -1);
        const c = classificar(alvo, mapa);
        if (c.estado !== "util" && c.estado !== "meio") break; // ponta já livre: recomputarBloco já cobriu
        const mesKey = iso(alvo).slice(0, 7);
        // abonada disponível p/ aquele mês conforme as REGRAS DO ENTE (teto anual,
        // 1/mês ou cota de mês duplo), e mês não usado em outro período do plano.
        const pode = podeAbonarNoMes(mesKey);
        if (!pode) break;

        // simula a compra e mede o ganho líquido de descanso
        const descAntes = diffDias(res.blocoInicio, res.blocoFim) + 1;
        const salvoIni = new Date(res.blocoInicio), salvoFim = new Date(res.blocoFim);
        if (pode === "duplo") mesesDuplosRestantes--; // consome a cota de mês duplo
        abonadasPorMes[mesKey] = abonadasNoMes(mesKey) + 1;
        const marca = { dt: new Date(alvo), motivo: "Abonada (ponta das férias)" };
        res.abonadas.push(marca);
        if (direcao === 1) res.blocoFim = new Date(alvo);
        else res.blocoInicio = new Date(alvo);
        recomputarBloco(res, mapa); // incorpora o dia + puxa fins de semana/feriados colados
        const descDepois = diffDias(res.blocoInicio, res.blocoFim) + 1;

        if (descDepois - descAntes < 1) {
          // não houve ganho real -> desfaz a compra e encerra esta ponta
          if (pode === "duplo") mesesDuplosRestantes++; // devolve a cota
          abonadasPorMes[mesKey] = abonadasNoMes(mesKey) - 1;
          res.abonadas = res.abonadas.filter((a) => a !== marca);
          res.blocoInicio = salvoIni; res.blocoFim = salvoFim;
          break;
        }
        // rótulo: distingue emenda que puxou descanso extra de dia simples colado
        marca.motivo = (descDepois - descAntes) > 1
          ? "Abonada (emenda na ponta das férias)"
          : "Abonada (dia extra na ponta das férias)";
      }
    }

    // ---- Doação de sangue "avulsa" ----
    // Se o modo usa doação mas ela não foi aproveitada como ponte, anexa-a a uma
    // ponta do bloco para render pelo menos +1 dia de folga. Assim o modo
    // "abonadas + doação" sempre entrega ao menos 1 dia a mais que "só abonadas".
    if (cfg.usarDoacao && res.doacoes.length === 0) {
      const depois = addDias(res.blocoFim, 1);
      const antes = addDias(res.blocoInicio, -1);
      const podeDepois = (classificar(depois, mapa).estado === "util" || classificar(depois, mapa).estado === "meio")
        && depois.getFullYear() === Number(getAnoAtivo()) && doacaoPermitida(depois);
      const podeAntes = (classificar(antes, mapa).estado === "util" || classificar(antes, mapa).estado === "meio")
        && antes.getFullYear() === Number(getAnoAtivo()) && doacaoPermitida(antes);

      // Preferimos a ponta que já encosta num fim de semana logo em seguida
      // (maior chance de "puxar" folga extra ao reexpandir); senão, qualquer uma.
      let escolhido = null;
      if (podeDepois && ehLivre(addDias(depois, 1), mapa)) escolhido = { dia: depois, dir: 1 };
      else if (podeAntes && ehLivre(addDias(antes, -1), mapa)) escolhido = { dia: antes, dir: -1 };
      else if (podeDepois) escolhido = { dia: depois, dir: 1 };
      else if (podeAntes) escolhido = { dia: antes, dir: -1 };

      if (escolhido) {
        res.doacoes.push({ dt: new Date(escolhido.dia), motivo: "Doação de sangue (dia extra na ponta)" });
        if (escolhido.dir === 1) res.blocoFim = new Date(escolhido.dia);
        else res.blocoInicio = new Date(escolhido.dia);
        recomputarBloco(res, mapa); // pode puxar um fim de semana colado
      }
    }
  }

  /* Recalcula blocoInicio/blocoFim cobrindo dias livres E dias comprados
   * (abonadas/doações), de forma que o bloco seja realmente contíguo. */
  function recomputarBloco(res, mapa) {
    const comprados = new Set(
      res.abonadas.map((a) => +a.dt)
        .concat(res.doacoes.map((d) => +d.dt))
        .concat((res.diasEspeciais || []).map((e) => +e.dt))
    );
    const coberto = (dt) => ehLivre(dt, mapa) || comprados.has(+new Date(dt.getFullYear(), dt.getMonth(), dt.getDate()));
    let cursor = addDias(res.blocoFim, 1);
    while (coberto(cursor)) { res.blocoFim = new Date(cursor); cursor = addDias(cursor, 1); }
    cursor = addDias(res.blocoInicio, -1);
    while (coberto(cursor)) { res.blocoInicio = new Date(cursor); cursor = addDias(cursor, -1); }
  }

  /* Pontuação: maximizar descanso por dia GASTO do saldo (férias+abonada+doação),
   * com bônus por emendas reais (feriados/facultativos em dia útil, nunca FDS).
   *
   * Nota: NÃO premiamos a simples quantidade de abonadas/doações usadas — isso
   * contrariaria o objetivo de "mais descanso por dia gasto" (duas opções com o
   * mesmo descanso, a que gasta MENOS recursos deve vencer). O mérito de gastar
   * um recurso já está refletido no ganho de `totalDescanso` e na `razao`. */
  function pontuar(res, mapa) {
    // Dias gastos do saldo do servidor: férias + abonadas + doações + dias
    // especiais (banco/TRE). Todos "custam" algo do servidor, então entram na
    // razão descanso/gasto (preferir soluções que rendem mais por dia gasto).
    // Guard: no modo "só folgas especiais" diasFerias=0; se nada for gasto,
    // evita divisão por zero.
    const diasGastos = res.diasFerias + res.abonadas.length + res.doacoes.length
      + (res.diasEspeciais ? res.diasEspeciais.length : 0);
    const razao = diasGastos > 0 ? res.totalDescanso / diasGastos : res.totalDescanso;
    const bonusEmenda = res.detalhesEmenda.length * 1.0; // só feriados/facult. em dia útil
    // M3: penalidade progressiva para feriados desperdiçados acima de 3 dias (evita engolir o recesso)
    const fatorPenalidade = res.feriadosDesperdicados > 3 ? 3.0 : 1.5;
    const penalidade = res.feriadosDesperdicados * fatorPenalidade;
    // Pequeno desempate: quando as férias CRUZAM a virada de mês, cabem abonadas
    // em meses diferentes (uma em cada ponta) — o que rende mais descanso. Este
    // bônus é só de desempate (não premia gasto de recurso: duas opções de mesmo
    // descanso e mesmo custo, prefere a que cruza o mês por ser mais flexível).
    const cruzaMes = res.inicioFerias.getMonth() !== res.fimFerias.getMonth() ? 0.5 : 0;
    // Diretriz: dias especiais (banco/TRE) devem, por excelência, ficar colados a
    // feriado/fim de semana. Premiamos cada dia especial cujo vizinho (dia antes
    // ou depois) seja livre (FDS/feriado/facultativo) e penalizamos o que ficar
    // "ilhado" entre dias úteis — assim o motor prefere a emenda limpa.
    let bonusEspecialEmenda = 0;
    if (res.diasEspeciais && res.diasEspeciais.length) {
      for (const e of res.diasEspeciais) {
        const encostaFolga = ehLivre(addDias(e.dt, 1), mapa) || ehLivre(addDias(e.dt, -1), mapa)
          || ehFimDeSemana(addDias(e.dt, 1)) || ehFimDeSemana(addDias(e.dt, -1));
        bonusEspecialEmenda += encostaFolga ? 0.6 : -0.4;
      }
    }
    return razao * 10 + res.totalDescanso + bonusEmenda - penalidade + cruzaMes + bonusEspecialEmenda;
  }

  /* Gera e ordena todas as sugestões do ano para o modo escolhido.
   *
   * restricoes (opcional) — usado no fracionamento (2º período de férias):
   *   {
   *     diasBloqueados: Set<string ISO>,  // dias cobertos por outro período já
   *                                       // escolhido (bloco inteiro). Sugestões
   *                                       // que toquem qualquer um são descartadas.
   *     mesesAbonadaUsados: Set<"AAAA-MM">, // meses em que já há abonada marcada
   *     doacoesUsadas: [Date],            // doações já marcadas no plano
   *     mesesPreferidos: [number],        // meses (0-11) para filtrar ANTES de deduplicar (A3)
   *     respeitarCLT: boolean             // opcional: evita início 2 dias antes de feriado/DSR (M4)
   *   }
   */
  function calcular(enteId, cidade, diasFerias, modo, restricoes, calendariosDoc, anoAtivo) {
    const calendarios = calendariosDoc || getCalendarios();
    const ano = anoAtivo || getAnoAtivo();
    const mapa = montarCalendario(enteId, cidade, calendarios, ano);
    const inicioAno = new Date(ano, 0, 1);
    const fimAno = new Date(ano, 11, 31);
    const candidatos = [];
    // Trabalha sobre uma CÓPIA das restrições para não mutar o objeto do chamador.
    const r = Object.assign({}, restricoes || {});

    // injeta as REGRAS DE ABONADA do ente (de data/entes.json via CALENDARIOS)
    // para que avaliarInicio/aplicarRecursos as respeitem. Fallback conservador.
    const enteObj = calendarios[ano].entes[enteId];
    r.regrasAbonada = (enteObj && enteObj.abonadas) || { maxPorMes: 1, tetoAno: 6, mesesDuplosNoAno: 0 };
    // "fracionado" = este cálculo é de um 2º período. A cota de "mês duplo"
    // (Limeira) NÃO vale quando fracionado. Preferimos a flag explícita passada
    // pelo chamador; se ausente, inferimos pela presença de restrições de plano
    // (compatibilidade com o fluxo atual do app.js).
    r.fracionado = (typeof r.fracionado === "boolean")
      ? r.fracionado
      : !!(r.diasBloqueados || r.mesesAbonadaUsados || r.doacoesUsadas);

    const ehUsp = enteId === "usp";
    const proibirSexta = ehUsp || !!(enteObj && enteObj.regrasInicio && enteObj.regrasInicio.proibirSexta) || !!r.proibirSexta;
    const proibirAntecedenciaFeriado = ehUsp || !!(enteObj && enteObj.regrasInicio && enteObj.regrasInicio.proibirAntecedenciaFeriado) || !!r.proibirAntecedenciaFeriado || !!r.respeitarCLT;

    const soFolgas = diasFerias <= 0; // modo "só folgas especiais" (sem gastar férias)
    for (let d = new Date(inicioAno); d <= fimAno; d = addDias(d, 1)) {
      const c = classificar(d, mapa);
      // Não iniciar em dia já livre (folga/facultativo) — desperdício.
      if (c.estado === "folga" || c.estado === "facultativo") continue;
      // garante que o bloco de férias caiba no ano (no modo só-folgas, basta 1 dia)
      if (!soFolgas && addDias(d, diasFerias - 1) > fimAno) break;

      // Regras de início de férias legais (USP / Férias Web / CLT art. 134 §3º):
      // É vedado iniciar férias às sextas-feiras (dois dias que antecedem o DSR)
      // e no período de dois dias que antecede feriado ou ponto facultativo.
      if (!soFolgas) {
        const fimTentativa = addDias(d, diasFerias - 1);
        // Não sobrepor dias de recesso institucional (ex.: recesso de fim de ano da USP)
        if (sobrepoeRecesso(d, fimTentativa, mapa)) continue;
        // Não encerrar férias em sábado ou domingo imediatamente antes de recesso/feriado
        if (ehFimDeSemanaPreFolga(fimTentativa, mapa)) continue;
        // Não encerrar férias em feriado oficial ou ponto facultativo (desperdício do dia de descanso)
        if (ehFeriadoOuFacultativo(fimTentativa, mapa)) continue;
        // Em períodos curtos (5 dias), férias não devem terminar em sábado/domingo (queima dia não trabalhado)
        if (diasFerias === 5 && ehFimDeSemana(fimTentativa)) continue;

        if (proibirSexta && d.getDay() === 5) continue;
        if (proibirAntecedenciaFeriado) {
          const prox1 = classificar(addDias(d, 1), mapa);
          const prox2 = classificar(addDias(d, 2), mapa);
          const ehFeriado = (cf) => (cf.estado === "folga" && cf.motivo !== "Fim de semana") || cf.estado === "facultativo";
          if (ehFeriado(prox1) || ehFeriado(prox2)) continue;
        }
      }

      // A3: Filtro de mês de preferência antes de deduplicar
      if (r.mesesPreferidos && r.mesesPreferidos.length) {
        if (!r.mesesPreferidos.includes(d.getMonth())) continue;
      }

      const sug = avaliarInicio(d, diasFerias, mapa, modo, r);
      // M3: descartar opções de férias que desperdiçam metade ou mais das férias sobre feriados/recesso
      if (!soFolgas && diasFerias >= 10 && sug.feriadosDesperdicados >= Math.ceil(diasFerias * 0.5)) {
        continue;
      }
      // No modo só-folgas, descarta sugestões que não conseguiram usar nenhum
      // dia especial (seriam só um dia útil solto, sem valor).
      if (soFolgas && sug.diasEspeciais.length === 0) continue;
      // Descarta sugestões cujo BLOCO toque qualquer dia bloqueado (regra B).
      if (r.diasBloqueados && blocoColide(sug, r.diasBloqueados)) continue;
      candidatos.push(sug);
    }

    candidatos.sort((a, b) => b.pontuacao - a.pontuacao);

    // Deduplica por bloco de folga (mesmo blocoInicio_blocoFim = mesmo descanso).
    // Entre sugestões de bloco idêntico, preferimos a de MENOR custo de recursos
    // (abonadas + doações); havendo empate, a de maior pontuação (que já é a 1ª
    // encontrada, pois a lista vem ordenada por pontuação desc).
    const custoRecursos = (s) => s.abonadas.length + s.doacoes.length + (s.diasEspeciais ? s.diasEspeciais.length : 0);
    const posPorBloco = new Map(); // chaveBloco -> índice em `unicos`
    const unicos = [];
    for (const sug of candidatos) {
      const chaveBloco = iso(sug.blocoInicio) + "_" + iso(sug.blocoFim);
      if (!posPorBloco.has(chaveBloco)) {
        posPorBloco.set(chaveBloco, unicos.length);
        unicos.push(sug);
      } else {
        const i = posPorBloco.get(chaveBloco);
        if (custoRecursos(sug) < custoRecursos(unicos[i])) unicos[i] = sug;
      }
    }
    // A3: Reordenar após a deduplicação
    unicos.sort((a, b) => b.pontuacao - a.pontuacao);
    return unicos;
  }

  /* Verifica se o bloco de folga de uma sugestão toca algum dia bloqueado. */
  function blocoColide(sug, diasBloqueados) {
    for (let d = new Date(sug.blocoInicio); d <= sug.blocoFim; d = addDias(d, 1)) {
      if (diasBloqueados.has(iso(d))) return true;
    }
    return false;
  }

  return {
    calcular,
    montarCalendario,
    classificar,
    configModo,
    helpers: { parse, iso, addDias, diffDias, fmt, fmtExt, ehFimDeSemana, DIAS_SEMANA, MESES, getCalendarios, getAnoAtivo }
  };
})();

if (typeof module === "object" && module.exports) {
  module.exports = Motor;
}
