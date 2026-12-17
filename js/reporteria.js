/**
 * Lector del libro "Reportería Demurrages <año> PUNTA TOTORALILLO".
 *
 * Es el registro comercial de la temporada: una fila por recalada con el
 * demurrage o despatch ya liquidado, más las hojas de apoyo que explican de
 * dónde salió cada cifra. No lo recalcula: lo lee. El motor de laytime de esta
 * app sirve para armar el time sheet de UNA recalada con el RTE del terminal;
 * este libro trae lo que se acordó con el armador, que es otra cosa y manda.
 *
 * Hojas que se usan:
 *   PUNTA TOTORALILLO          una fila por recalada, con demurrage/despatch
 *   Ops time VS Time allowed   espera antes del amarre vs operación de carga
 *   Delays                     cada detención con su categoría, días y costo
 *   Weather Cause              días perdidos por causa climática y trimestre
 *   Plan de embarque           laycan de las recaladas que vienen
 *
 * Defensivo a propósito: si una hoja falta o cambia de forma, devuelve lo que
 * pudo leer y un aviso, en vez de fallar. El libro lo mantienen personas.
 */
(function(global){
  "use strict";

  function normalizar(t){
    return String(t == null ? "" : t)
      .normalize("NFD").replace(/[̀-ͯ]/g,"")
      .toLowerCase().replace(/\s+/g," ").trim();
  }

  function hoja(libro, nombre){
    var objetivo = normalizar(nombre);
    for(var i=0;i<libro.SheetNames.length;i++){
      if(normalizar(libro.SheetNames[i]) === objetivo) return libro.Sheets[libro.SheetNames[i]];
    }
    return null;
  }

  function letra(i){
    var s = "";
    i = i + 1;
    while(i > 0){
      var r = (i - 1) % 26;
      s = String.fromCharCode(65 + r) + s;
      i = Math.floor((i - 1) / 26);
    }
    return s;
  }

  function celda(ws, ref){
    if(!ws) return null;
    var c = ws[ref];
    return (c && c.v !== undefined) ? c.v : null;
  }

  function texto(ws, col, fila){
    var v = celda(ws, col + fila);
    return v == null ? "" : String(v).trim();
  }

  function numero(v){
    if(v == null || v === "") return null;
    var n = typeof v === "number" ? v : parseFloat(String(v).replace(/\./g,"").replace(",","."));
    return isNaN(n) ? null : n;
  }

  function num(ws, col, fila){ return numero(celda(ws, col + fila)); }

  /**
   * Celda de fecha (Date o serial de Excel) -> Date local, o null.
   *
   * Se redondea al minuto. El serial de Excel es un flotante y el viaje de
   * ida y vuelta pierde fracciones: 16:06 vuelve como 16:05:59,9. En este
   * libro todas las horas están anotadas al minuto, y un segundo de menos en
   * un ATB se arrastra hasta los días de espera que alimentan el análisis.
   */
  function fecha(ws, col, fila){
    var v = celda(ws, col + fila);
    var d = null;
    if(v instanceof Date) d = v;
    else if(typeof v === "number"){
      d = new Date(Math.round((v - 25569) * 86400000));
      d = new Date(d.getTime() + d.getTimezoneOffset()*60000);
    }
    if(!d || isNaN(d.getTime())) return null;
    return new Date(Math.round(d.getTime() / 60000) * 60000);
  }

  /** Última fila usada de la hoja, según su rango declarado. */
  function ultimaFila(ws, tope){
    if(!ws || !ws["!ref"]) return 0;
    var m = /:([A-Z]+)(\d+)$/.exec(String(ws["!ref"]).toUpperCase());
    return m ? Math.min(+m[2], tope || 5000) : 0;
  }

  /** Índice (base 0) de la última columna usada de la hoja. */
  function ultimaColumna(ws, tope){
    if(!ws || !ws["!ref"]) return 0;
    var m = /:([A-Z]+)\d+$/.exec(String(ws["!ref"]).toUpperCase());
    if(!m) return 0;
    var n = 0;
    for(var i = 0; i < m[1].length; i++) n = n * 26 + (m[1].charCodeAt(i) - 64);
    return Math.min(n - 1, tope || 50);
  }

  var TRIMESTRES = {Q1:true, Q2:true, Q3:true, Q4:true};
  function trimestre(v){
    var t = String(v == null ? "" : v).trim().toUpperCase();
    return TRIMESTRES[t] ? t : null;
  }

  /** El trimestre de calendario de una fecha: Q1 enero-marzo … Q4 octubre-diciembre. */
  function trimestreDeFecha(d){
    var f = (d instanceof Date) ? d : new Date(d);
    return isNaN(f) ? null : "Q" + (Math.floor(f.getMonth() / 3) + 1);
  }

  /**
   * Recaladas donde el despatch quedó anotado dos veces.
   *
   * El libro tiene una columna para el demurrage y otra para el despatch, y
   * la convención es que nunca coexisten: el despatch va en su columna, en
   * negativo. El libro de noviembre de 2026 trae MINERAL BOTSWANA con
   * −18.988 en LAS DOS, o sea el mismo despatch escrito dos veces.
   *
   * Sumar las dos columnas lo cobra dos veces: ese trimestre quedaba US$
   * 18.988 por debajo de lo que dice el propio libro, y la diferencia no se
   * ve por ninguna parte —son dos celdas iguales en una fila de 41—. Por eso
   * la suma lo cuenta una sola vez y acá se nombra la fila, para que se pueda
   * arreglar en el Excel en vez de arrastrarlo todo el año.
   */
  function despatchDuplicado(recaladas){
    return (recaladas || []).filter(function(r){
      var dem = Number(r.demurrage) || 0, des = Number(r.despatch) || 0;
      return dem < 0 && des < 0 && Math.abs(dem - des) < 1;
    }).map(function(r){
      return {nave: r.nave, trimestre: r.trimestre, monto: Math.abs(Number(r.demurrage) || 0)};
    });
  }

  /**
   * Una recalada con forma de fila del libro, armada con el cálculo propio.
   *
   * El libro de reportería lo regenera el área comercial cada cierto tiempo
   * y trae el demurrage YA LIQUIDADO con el armador. Entremedio el terminal
   * sigue cerrando embarques que el libro todavía no tiene, y la temporada
   * se quedaba congelada en el último mes del libro: sin Q4, sin noviembre,
   * y con el acumulado del año parado aunque hubiera naves cargadas.
   *
   * Esto arma la fila que falta desde el CNN-EMB y el time sheet propio,
   * marcada `provisoria: true`. La marca no es decorativa: es la diferencia
   * entre una cifra que se acordó con el armador y una que se calculó acá,
   * y todo lo que muestre estas filas tiene que poder decirlo.
   *
   * Sin nave o sin fecha de cierre no se arma nada: una fila sin trimestre
   * no entra en ningún agregado y solo ensuciaría la tabla.
   */
  function filaProvisoria(reg, calc){
    var c = (reg && reg.campos) || {};
    var h = (calc && calc.hitos) || {};
    var cierre = h.finCarga || h.ultimaEspia || h.inicioCarga || null;
    var q = cierre ? trimestreDeFecha(cierre) : null;
    if(!c.nave || !q) return null;
    var ts = calc && calc.ts;
    var n = function(v){ return Number(v) || 0; };
    return {
      trimestre: q,
      nave: c.nave,
      codigo: c.codigo || "",
      inco: "",
      producto: "",
      laycanDesde: null,
      laycanHasta: null,
      eta: h.eta || null,
      nor: h.nor || null,
      /* El tonelaje del cálculo, que es el del draft survey cuando lo hay:
         el mismo que alimenta el laytime de esa nave. */
      cargo: n(calc && calc.tonelaje),
      atb: h.primeraEspia || null,      // el ATB del libro es la 1ª espía
      inicioCarga: h.inicioCarga || null,
      finCarga: h.finCarga || null,
      rate: n(c.tarifaDemurrage),
      /* El libro trae el despatch en negativo y nunca junto al demurrage;
         `netoLiquidado` los suma tal cual, así que acá se respeta el signo. */
      demurrage: ts ? Math.round(ts.montoDemurrage) : 0,
      despatch: ts ? -Math.round(ts.montoDespatch) : 0,
      comentario: "",
      provisoria: true
    };
  }

  /**
   * Recaladas cuyo trimestre declarado no cuadra con NINGUNA de sus fechas.
   *
   * Se exige que todos los hitos caigan en el mismo trimestre antes de
   * reclamar: una nave que atraca el 29 de septiembre y termina de cargar el
   * 2 de octubre cruza el corte de verdad, y el libro puede ponerla en
   * cualquiera de los dos con razón. Avisar ahí sería ruido, y un aviso que
   * se equivoca se deja de leer.
   */
  function desencajadas(recaladas){
    var HITOS = ["laycanDesde", "laycanHasta", "eta", "nor", "atb", "inicioCarga", "finCarga"];
    return (recaladas || []).map(function(r){
      if(!r.trimestre) return null;
      var qs = {}, fechas = [];
      HITOS.forEach(function(k){
        var q = r[k] ? trimestreDeFecha(r[k]) : null;
        if(q){ qs[q] = true; fechas.push(new Date(r[k])); }
      });
      var claves = Object.keys(qs);
      if(claves.length !== 1 || claves[0] === r.trimestre) return null;
      fechas.sort(function(a, b){ return a - b; });
      var iso = function(f){ return f.toISOString().slice(0, 10); };
      return {nave: r.nave, declarado: r.trimestre, porFecha: claves[0],
              desde: iso(fechas[0]), hasta: iso(fechas[fechas.length - 1])};
    }).filter(Boolean);
  }

  /* ─────────────────── una fila por recalada ─────────────────── */

  function leerRecaladas(ws){
    var out = [];
    if(!ws) return out;
    var fin = ultimaFila(ws, 400);
    for(var f = 2; f <= fin; f++){
      var q = trimestre(celda(ws, "A" + f));
      var nave = texto(ws, "B", f);
      if(!q || !nave) continue;
      out.push({
        trimestre: q,
        nave: nave,
        inco: texto(ws, "C", f),
        producto: texto(ws, "D", f),
        laycanDesde: fecha(ws, "E", f),
        laycanHasta: fecha(ws, "F", f),
        eta: fecha(ws, "G", f),
        nor: fecha(ws, "H", f),
        cargo: num(ws, "I", f),
        atb: fecha(ws, "J", f),
        inicioCarga: fecha(ws, "K", f),
        finCarga: fecha(ws, "L", f),
        rate: num(ws, "M", f),
        // Demurrage y despatch viven en columnas distintas y nunca coexisten:
        // el despatch viene con signo negativo en el libro.
        demurrage: num(ws, "N", f) || 0,
        despatch: num(ws, "O", f) || 0,
        comentario: texto(ws, "P", f)
      });
    }
    return out;
  }

  /* ──────── espera antes del amarre vs operación de carga ────── */

  function leerTiempos(ws){
    var out = [];
    if(!ws) return out;
    var fin = ultimaFila(ws, 400);
    for(var f = 5; f <= fin; f++){
      var q = trimestre(celda(ws, "A" + f));
      var nave = texto(ws, "B", f);
      if(!q || !nave) continue;
      out.push({
        trimestre: q,
        nave: nave,
        nor: fecha(ws, "C", f),
        esperaAmarre: num(ws, "E", f) || 0,
        malTiempo: num(ws, "F", f) || 0,
        operacionCarga: num(ws, "G", f) || 0,
        tasaDiaria: num(ws, "H", f),
        tasaContrato: num(ws, "I", f),
        timeAllowed: num(ws, "J", f) || 0,
        netTimeUsed: num(ws, "K", f) || 0,
        esperaNorAmarre: num(ws, "L", f) || 0
      });
    }
    return out;
  }

  /* ─────────────── cada detención, con su categoría ──────────── */

  function leerDetenciones(ws){
    var out = [];
    if(!ws) return out;
    var fin = ultimaFila(ws, 5000);
    var ultimoQ = null, ultimaNave = null;
    for(var f = 3; f <= fin; f++){
      // La hoja repite la nave solo en su primera fila: las siguientes quedan
      // en blanco y heredan. Sin arrastrar el último valor, cada detención
      // salvo la primera quedaría sin nave ni trimestre.
      var q = trimestre(celda(ws, "A" + f));
      var nave = texto(ws, "B", f);
      if(q) ultimoQ = q;
      if(nave) ultimaNave = nave;
      var categoria = texto(ws, "K", f);
      if(!categoria || !ultimoQ) continue;
      out.push({
        trimestre: ultimoQ,
        nave: ultimaNave || "",
        categoria: categoria,
        inicio: fecha(ws, "L", f),
        fin: fecha(ws, "M", f),
        rate: num(ws, "N", f),
        dias: num(ws, "O", f) || 0,
        costo: num(ws, "P", f) || 0,
        detalleSof: texto(ws, "Q", f),
        comentarioTerminal: texto(ws, "R", f),
        observacion: texto(ws, "S", f)
      });
    }
    return out;
  }

  /* ───────────── días perdidos por causa climática ───────────── */

  /**
   * Cada bloque se busca por su rótulo —una celda que dice Q1…Q4 con la
   * palabra "Causa" justo debajo— y no por coordenada fija. El libro de
   * diciembre sumó el bloque de Q4 abajo a la derecha, fuera de la franja
   * de los otros tres, y leyendo por coordenada el trimestre entero no
   * existía: el panel de clima mostraba la temporada sin su último cuarto.
   * La palabra "Causa" es la que distingue un bloque del rótulo suelto que
   * la tabla dinámica deja arriba de todo.
   */
  function leerClima(ws){
    var out = [];
    if(!ws) return out;
    var fin = ultimaFila(ws, 200);
    var ancho = ultimaColumna(ws, 40);
    var vistos = {};
    for(var c = 0; c <= ancho; c++){
      var col = letra(c), sig = letra(c + 1);
      for(var f = 1; f <= fin; f++){
        var q = trimestre(celda(ws, col + f));
        if(!q || vistos[q]) continue;
        if(normalizar(celda(ws, col + (f + 1))) !== "causa") continue;
        vistos[q] = true;
        for(var r = f + 2; r <= fin; r++){
          var causa = texto(ws, col, r);
          if(!causa) break;
          var dias = num(ws, sig, r);
          if(dias == null) continue;
          /* "Sin detención" es el complemento del trimestre, no una causa. */
          if(normalizar(causa).indexOf("sin detencion") === 0) continue;
          out.push({trimestre: q, causa: causa, dias: dias});
        }
      }
    }
    return out;
  }

  /* ──────────────── laycan de lo que viene ───────────────────── */

  /**
   * El plan trae dos bloques: el vigente y una versión anterior. Se lee el que
   * arranca más abajo, que es el actualizado, y si no está, el de arriba.
   */
  function leerPlan(ws){
    if(!ws) return [];
    var fin = ultimaFila(ws, 200);
    var ancho = ultimaColumna(ws, 40);
    /* Las columnas se ubican por el nombre de la cabecera y no por su letra.
       El libro de diciembre corrió la tabla una columna a la izquierda y le
       sacó "contrato": con las letras fijas el plan entero se leía vacío, sin
       un solo aviso, porque la hoja estaba y lo que falló fue el calce. */
    var cabeceras = [];
    for(var f = 1; f <= fin; f++){
      for(var c = 0; c <= ancho; c++){
        if(normalizar(celda(ws, letra(c) + f)) === "trimestre"){
          cabeceras.push({fila: f, col: c});
          break;
        }
      }
    }
    if(!cabeceras.length) return [];
    /* Dos bloques: el vigente abajo y una versión anterior arriba. */
    var cab = cabeceras[cabeceras.length - 1];
    var mapa = {};
    for(var k = cab.col; k <= ancho; k++){
      var n = normalizar(celda(ws, letra(k) + cab.fila));
      if(n && !(n in mapa)) mapa[n] = letra(k);
    }
    function columna(){
      for(var i = 0; i < arguments.length; i++){
        if(mapa[arguments[i]]) return mapa[arguments[i]];
      }
      return null;
    }
    var cTri = columna("trimestre"), cNave = columna("nave");
    if(!cTri || !cNave) return [];
    var cMes      = columna("mes"),
        cPuerto   = columna("puerto"),
        cDesde    = columna("inicio laycan", "laycan from", "laycan desde"),
        cHasta    = columna("fin laycan", "laycan to", "laycan hasta"),
        cEta      = columna("eta/ata", "eta"),
        cEtb      = columna("etb/atb", "etb"),
        cEtd      = columna("etd", "etd/atd"),
        cInco     = columna("inco"),
        cContrato = columna("contrato"),
        cDestino  = columna("destino"),
        cProducto = columna("producto"),
        cTon      = columna("total", "total general", "tonelaje");
    function t(c, r){ return c ? texto(ws, c, r) : ""; }
    function fe(c, r){ return c ? fecha(ws, c, r) : null; }
    var out = [];
    for(var r = cab.fila + 1; r <= fin; r++){
      var q = trimestre(celda(ws, cTri + r));
      var nave = t(cNave, r);
      if(!q || !nave) continue;
      out.push({
        trimestre: q,
        mes: t(cMes, r),
        puerto: t(cPuerto, r),
        laycanDesde: fe(cDesde, r),
        laycanHasta: fe(cHasta, r),
        eta: fe(cEta, r),
        etb: fe(cEtb, r),
        etd: fe(cEtd, r),
        nave: nave,
        inco: t(cInco, r),
        contrato: t(cContrato, r),
        destino: t(cDestino, r),
        producto: t(cProducto, r),
        tonelaje: cTon ? num(ws, cTon, r) : null
      });
    }
    return out;
  }

  /* ───────────────────── punto de entrada ────────────────────── */

  function desdeLibro(libro){
    var avisos = [];
    var hRecaladas = hoja(libro, "PUNTA TOTORALILLO");
    var hTiempos   = hoja(libro, "Ops time VS Time allowed");
    var hDelays    = hoja(libro, "Delays");
    var hClima     = hoja(libro, "Weather Cause");
    var hPlan      = hoja(libro, "Plan de embarque");

    if(!hRecaladas) avisos.push("No se encontró la hoja PUNTA TOTORALILLO: sin ella no hay temporada que mostrar.");
    if(!hTiempos)   avisos.push("No se encontró «Ops time VS Time allowed»: no se puede separar la espera de la operación de carga.");
    if(!hDelays)    avisos.push("No se encontró la hoja Delays: las detenciones se arman con las " +
                      "categorías de los CNN-EMB guardados, sin su costo en dólares ni el conteo de paradas.");
    /* Estas dos faltaban en la lista y el libro de noviembre llegó sin
       ninguna de las dos. Los paneles de adentro lo dicen, pero están
       plegados: quien carga el libro ve este aviso y nada más, así que si
       acá no se nombran, la app se queda callada sobre media hoja perdida y
       el que lo note tiene que ser la persona. */
    if(!hClima)     avisos.push("No se encontró la hoja «Weather Cause»: los días por clima salen de las " +
                      "categorías climáticas de los CNN-EMB guardados.");
    if(!hPlan)      avisos.push("No se encontró la hoja «Plan de embarque»: sin ella no hay exposición del plan ni ETA nominado.");

    var datos = {
      recaladas:   leerRecaladas(hRecaladas),
      tiempos:     leerTiempos(hTiempos),
      detenciones: leerDetenciones(hDelays),
      clima:       leerClima(hClima),
      plan:        leerPlan(hPlan)
    };

    if(hRecaladas && !datos.recaladas.length){
      avisos.push("La hoja PUNTA TOTORALILLO no trajo ninguna recalada con trimestre y nave.");
    }

    /* El trimestre lo declara la columna A y es la que manda: no se deduce
       de la fecha, porque el libro es lo que se presenta y lo que se audita,
       y una app que «corrige» en silencio deja dos cifras distintas para la
       misma temporada sin que nadie sepa cuál citar.
       Pero cuando no cuadra hay que decirlo. Los trimestres son los del
       calendario —Q1 enero a marzo, Q4 octubre a diciembre— y una recalada
       cuyos hitos caen enteros en otro trimestre del que dice la columna A
       es un error de tipeo en el Excel, no un caso de borde. Pasó: MINERAL
       BOTSWANA, con laycan, NOR, atraque y carga los siete en octubre,
       rotulada Q3. Con eso Q4 no existía en el filtro y la nave entraba en
       los totales del trimestre equivocado. */
    despatchDuplicado(datos.recaladas).forEach(function(d){
      avisos.push("«" + d.nave + "» (" + d.trimestre + ") trae el mismo despatch en las dos " +
        "columnas, demurrage y despatch: US$ " + Math.round(d.monto).toLocaleString("es-CL") +
        ". Se cuenta una sola vez; conviene dejar la celda de demurrage en cero en el libro.");
    });

    desencajadas(datos.recaladas).forEach(function(d){
      avisos.push("«" + d.nave + "» dice " + d.declarado + " en la columna A, pero sus fechas " +
        "están todas en " + d.porFecha + " (" + d.desde + " a " + d.hasta + "). " +
        "Revisa el trimestre en el libro: así queda contada en el trimestre equivocado.");
    });

    /* Las dos hojas principales describen las mismas recaladas. Si una trae
       naves que la otra no, los promedios de espera salen sobre un universo
       distinto al de los montos, y nadie lo nota mirando el resultado. */
    if(datos.recaladas.length && datos.tiempos.length){
      /* La llave lleva el trimestre, igual que la de trimestres.js. Con el
         nombre solo, una nave que vuelve —NISEKO QUEEN está en Q2 y en Q3—
         daba por cubierto el Q3 porque existía su fila de Q2, y el aviso
         callaba mientras la espera de esa recalada quedaba fuera del total.
         Un aviso que no avisa es peor que no tenerlo. */
      var enTiempos = {};
      datos.tiempos.forEach(function(t){ enTiempos[t.trimestre + "|" + normalizar(t.nave)] = true; });
      var faltan = datos.recaladas.filter(function(r){
        return !enTiempos[r.trimestre + "|" + normalizar(r.nave)];
      });
      if(faltan.length){
        avisos.push("Sin tiempos de espera: " +
          faltan.map(function(r){ return r.nave + " (" + r.trimestre + ")"; }).join(", ") +
          ". Entran en los montos del trimestre pero no en el análisis de espera.");
      }
    }

    return {datos: datos, avisos: avisos};
  }

  var api = {
    trimestreDeFecha: trimestreDeFecha, desencajadas: desencajadas,
    filaProvisoria: filaProvisoria, despatchDuplicado: despatchDuplicado,
    desdeLibro: desdeLibro,
    leerRecaladas: leerRecaladas,
    leerTiempos: leerTiempos,
    leerDetenciones: leerDetenciones,
    leerClima: leerClima,
    leerPlan: leerPlan,
    normalizar: normalizar,
    letra: letra
  };

  if(typeof module === "object" && module.exports) module.exports = api;
  else global.Reporteria = api;

})(typeof window !== "undefined" ? window : globalThis);
