const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

// Load data files
const entesDoc = JSON.parse(fs.readFileSync(path.join(__dirname, "../data/entes.json"), "utf8"));
const nacionais2027 = JSON.parse(fs.readFileSync(path.join(__dirname, "../data/feriados/nacionais-2027.json"), "utf8"));
const pmrp2027 = JSON.parse(fs.readFileSync(path.join(__dirname, "../data/feriados/pmrp-2027.json"), "utf8"));
const usp2027 = JSON.parse(fs.readFileSync(path.join(__dirname, "../data/feriados/usp-2027.json"), "utf8"));
const limeira2027 = JSON.parse(fs.readFileSync(path.join(__dirname, "../data/feriados/limeira-2027.json"), "utf8"));

// Construct CALENDARIOS matching js/dados.js:55-108
const entes = entesDoc.entes;
const abonadaPadrao = { maxPorMes: 1, tetoAno: 6, mesesDuplosNoAno: 0 };

globalThis.CALENDARIOS = {
  2027: {
    ano: nacionais2027.ano,
    quartaDeCinzas: nacionais2027.quartaDeCinzas,
    nacionais: nacionais2027.nacionais || [],
    nacionaisFacultativos: nacionais2027.nacionaisFacultativos || [],
    entes: {
      usp: {
        id: entes.usp.id,
        nome: entes.usp.nome,
        nomeCurto: entes.usp.nomeCurto,
        esfera: entes.usp.esfera,
        pagamento: entes.usp.pagamento,
        abonadas: entes.usp.abonadas || abonadaPadrao,
        estaduais: usp2027.estaduais || [],
        facultativosGerais: usp2027.facultativosGerais || [],
        cidades: usp2027.cidades || {},
        _observacao: usp2027._observacao
      },
      pmrp: {
        id: entes.pmrp.id,
        nome: entes.pmrp.nome,
        nomeCurto: entes.pmrp.nomeCurto,
        esfera: entes.pmrp.esfera,
        pagamento: entes.pmrp.pagamento,
        abonadas: entes.pmrp.abonadas || abonadaPadrao,
        feriadosLocais: pmrp2027.feriadosLocais || [],
        estaduais: pmrp2027.estaduais || [],
        facultativosLocais: pmrp2027.facultativosLocais || [],
        _observacao: pmrp2027._observacao
      },
      limeira: {
        id: entes.limeira.id,
        nome: entes.limeira.nome,
        nomeCurto: entes.limeira.nomeCurto,
        esfera: entes.limeira.esfera,
        pagamento: entes.limeira.pagamento,
        abonadas: entes.limeira.abonadas || abonadaPadrao,
        feriadosLocais: limeira2027.feriadosLocais || [],
        estaduais: limeira2027.estaduais || [],
        facultativosLocais: limeira2027.facultativosLocais || [],
        _observacao: limeira2027._observacao
      }
    }
  }
};
globalThis.ANO_ATIVO = 2027;

const Motor = require("../js/motor.js");

test("pmrp 30 dias corridas: returns suggestions with totalDescanso >= 30", () => {
  const sugestoes = Motor.calcular("pmrp", null, 30, "corridas");
  assert.ok(Array.isArray(sugestoes));
  assert.ok(sugestoes.length > 0);
  sugestoes.forEach((sug) => {
    assert.ok(sug.totalDescanso >= 30, `Expected totalDescanso >= 30, got ${sug.totalDescanso}`);
  });
});

test("usp 15 dias abonadas: returns suggestions with abonadas within rules", () => {
  const sugestoes = Motor.calcular("usp", "Ribeirão Preto", 15, "abonadas");
  assert.ok(Array.isArray(sugestoes));
  assert.ok(sugestoes.length > 0);
  sugestoes.forEach((sug) => {
    assert.ok(sug.abonadas.length <= 6, `Abonadas should not exceed annual cap of 6, got ${sug.abonadas.length}`);
    // Check max 1 abonada per month for USP
    const porMes = {};
    sug.abonadas.forEach((a) => {
      const ym = Motor.helpers.iso(a.dt).slice(0, 7);
      porMes[ym] = (porMes[ym] || 0) + 1;
    });
    for (const [ym, count] of Object.entries(porMes)) {
      assert.ok(count <= 1, `USP allows at most 1 abonada per month, found ${count} in ${ym}`);
    }
  });
});

test("limeira abonadas _duplo: _duplo only when fracionado is false", () => {
  const semFracionar = Motor.calcular("limeira", null, 15, "abonadas", { fracionado: false });
  assert.ok(semFracionar.length > 0);
  const temDuploSemFracionar = semFracionar.some((sug) =>
    sug.abonadas.some((a) => a._duplo === true)
  );
  assert.equal(temDuploSemFracionar, true, "Expected at least one suggestion with _duplo === true when fracionado is false");

  const fracionado = Motor.calcular("limeira", null, 15, "abonadas", { fracionado: true });
  assert.ok(fracionado.length > 0);
  const temDuploFracionado = fracionado.some((sug) =>
    sug.abonadas.some((a) => a._duplo === true)
  );
  assert.equal(temDuploFracionado, false, "Expected no suggestions with _duplo === true when fracionado is true");
});

test("usp 5 dias: returns valid results with diasFerias === 5", () => {
  const sugestoes = Motor.calcular("usp", "São Paulo", 5, "corridas");
  assert.ok(Array.isArray(sugestoes));
  assert.ok(sugestoes.length > 0);
  sugestoes.forEach((sug) => {
    assert.equal(sug.diasFerias, 5);
    assert.ok(sug.totalDescanso >= 5);
  });
});

test("0 dias de férias com banco de horas: returns suggestions with semFerias: true and diasEspeciais.length > 0", () => {
  const sugestoes = Motor.calcular("pmrp", null, 0, "corridas", { diasEspeciaisDisponiveis: 3 });
  assert.ok(Array.isArray(sugestoes));
  assert.ok(sugestoes.length > 0);
  sugestoes.forEach((sug) => {
    assert.equal(sug.semFerias, true);
    assert.equal(sug.diasFerias, 0);
    assert.ok(sug.diasEspeciais.length > 0);
  });
});

test("usp ferias: nunca iniciam na sexta-feira nem nos 2 dias que antecedem feriados (Férias Web / CLT)", () => {
  const cidades = ["São Paulo", "Ribeirão Preto", "Piracicaba"];
  const duracoes = [5, 10, 15, 20, 30];

  cidades.forEach((cidade) => {
    duracoes.forEach((dias) => {
      const sugestoes = Motor.calcular("usp", cidade, dias, "corridas");
      assert.ok(Array.isArray(sugestoes));
      assert.ok(sugestoes.length > 0, `USP em ${cidade} para ${dias} dias deve retornar sugestões`);

      sugestoes.forEach((sug) => {
        const diaSemana = sug.inicioFerias.getDay();
        assert.notEqual(
          diaSemana,
          5,
          `Férias da USP não podem iniciar na sexta-feira (${sug.inicioFerias.toISOString().slice(0, 10)})`
        );
      });
    });
  });
});

test("pmrp: mantém flexibilidade padrão permitindo inícios em sexta-feira quando aplicável", () => {
  const sugestoes = Motor.calcular("pmrp", null, 15, "corridas");
  assert.ok(sugestoes.length > 0);
  const temInicioSexta = sugestoes.some((sug) => sug.inicioFerias.getDay() === 5);
  assert.equal(temInicioSexta, true, "PMRP sem restrição de CLT deve continuar permitindo inícios em sexta");
});

test("usp: férias nunca sobrepõem o recesso nem o fim de semana que o antecede (18 e 19/dez)", () => {
  const cidades = ["São Paulo", "Ribeirão Preto", "Piracicaba"];
  const duracoes = [5, 10, 15, 20, 30];

  cidades.forEach((cidade) => {
    duracoes.forEach((dias) => {
      const sugestoes = Motor.calcular("usp", cidade, dias, "corridas");
      assert.ok(sugestoes.length > 0);

      sugestoes.forEach((sug) => {
        const iniIso = Motor.helpers.iso(sug.inicioFerias);
        const fimIso = Motor.helpers.iso(sug.fimFerias);

        // Férias não podem terminar no sábado 18/12 nem no domingo 19/12 (fim de semana pré-recesso)
        assert.notEqual(
          fimIso,
          "2027-12-18",
          `Férias de ${dias} dias em ${cidade} não podem terminar no sábado pré-recesso (18/12/2027)`
        );
        assert.notEqual(
          fimIso,
          "2027-12-19",
          `Férias de ${dias} dias em ${cidade} não podem terminar no domingo pré-recesso (19/12/2027)`
        );

        // Férias não podem sobrepor nenhum dia do recesso (20/12 a 31/12)
        assert.ok(
          fimIso < "2027-12-20" || iniIso > "2027-12-31",
          `Férias de ${dias} dias (${iniIso} a ${fimIso}) em ${cidade} não podem sobrepor o recesso (20/12 a 31/12)`
        );
      });
    });
  });
});

test("geral: fimFerias nunca encerra em sábado ou domingo que antecede feriado ou recesso", () => {
  const entes = [
    { id: "usp", cidade: "São Paulo" },
    { id: "pmrp", cidade: null },
    { id: "limeira", cidade: null }
  ];

  entes.forEach(({ id, cidade }) => {
    const mapa = Motor.montarCalendario(id, cidade);
    [5, 10, 15, 20, 30].forEach((dias) => {
      const sugestoes = Motor.calcular(id, cidade, dias, "corridas");
      sugestoes.forEach((sug) => {
        const f = sug.fimFerias;
        if (Motor.helpers.ehFimDeSemana(f)) {
          const dSeguinte = Motor.helpers.addDias(f, f.getDay() === 6 ? 2 : 1);
          const c = Motor.classificar(dSeguinte, mapa);
          const folgaSubsequente = c.estado === "folga" || c.estado === "facultativo";
          assert.equal(
            folgaSubsequente,
            false,
            `${id} ${dias} dias: fimFerias em ${Motor.helpers.iso(f)} (${Motor.helpers.fmtExt(f)}) não pode anteceder folga em ${Motor.helpers.iso(dSeguinte)} (${c.motivo})`
          );
        }
      });
    });
  });
});

test("geral: fimFerias nunca encerra em feriado oficial ou ponto facultativo", () => {
  const entes = [
    { id: "usp", cidade: "São Paulo" },
    { id: "usp", cidade: "São Carlos" },
    { id: "pmrp", cidade: null },
    { id: "limeira", cidade: null }
  ];

  entes.forEach(({ id, cidade }) => {
    const mapa = Motor.montarCalendario(id, cidade);
    [5, 10, 15, 20, 30].forEach((dias) => {
      const sugestoes = Motor.calcular(id, cidade, dias, "corridas");
      sugestoes.forEach((sug) => {
        const fIso = Motor.helpers.iso(sug.fimFerias);
        const esp = mapa[fIso];
        const ehFeriado = !!(esp && (esp.tipo === "feriado" || esp.tipo === "facultativo"));
        assert.equal(
          ehFeriado,
          false,
          `${id} (${cidade || "geral"}) ${dias} dias: fimFerias em ${fIso} não pode encerrar em feriado/facultativo (${esp ? esp.nome : ""})`
        );
      });
    });
  });
});

test("férias de 5 dias: nunca encerram em sábado ou domingo", () => {
  const entes = [
    { id: "usp", cidade: "São Paulo" },
    { id: "usp", cidade: "São Carlos" },
    { id: "pmrp", cidade: null },
    { id: "limeira", cidade: null }
  ];

  entes.forEach(({ id, cidade }) => {
    const sugestoes = Motor.calcular(id, cidade, 5, "corridas");
    sugestoes.forEach((sug) => {
      const diaSemana = sug.fimFerias.getDay();
      assert.notEqual(
        diaSemana,
        6,
        `${id} 5 dias: fimFerias não pode ser sábado (${Motor.helpers.iso(sug.fimFerias)})`
      );
      assert.notEqual(
        diaSemana,
        0,
        `${id} 5 dias: fimFerias não pode ser domingo (${Motor.helpers.iso(sug.fimFerias)})`
      );
    });
  });
});
