/**
 * Pruebas del lector del libro CNN-EMB-XXX.xlsx.  node tests/importar-rte.test.js
 *
 * El caso que motivó estas pruebas: el bloque de productividad del RTE se leía
 * con la etiqueta clavada en la columna B y el valor en la C.  En la planilla
 * real esos rótulos viven en celdas combinadas, así que Excel guarda el texto
 * en otra columna, la lectura devolvía null y las tres tasas salían en blanco
 * en el dashboard sin decir por qué.  Ahora se busca por texto, no por
 * coordenada, y estas pruebas fijan ese comportamiento.
 */
var XLSX = require("../js/vendor/xlsx.full.min.js");
var I = require("../js/importar-rte.js");

var fallas = 0, total = 0;
function chequear(nombre, obtenido, esperado, tol){
  total++;
  var ok = (typeof esperado === "number")
    ? Math.abs(obtenido - esperado) <= (tol === undefined ? 1e-6 : tol)
    : obtenido === esperado;
  if(!ok) fallas++;
  console.log((ok ? "  PASS " : "  FALLA") + " | " + nombre + " -> " + obtenido +
    (ok ? "" : "  (esperado " + esperado + ")"));
}
function bloque(t){ console.log("\n" + t); }

/** Construye un libro a partir de {hoja: [[fila], ...]}. */
function libro(hojas){
  var wb = XLSX.utils.book_new();
  Object.keys(hojas).forEach(function(n){
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(hojas[n]), n);
  });
  return XLSX.read(XLSX.write(wb, {type:"array", bookType:"xlsx"}), {type:"array", cellDates:true});
}
var D = function(y,m,d,h,mi){ return new Date(y, m-1, d, h||0, mi||0); };

function fila(col, valores){          // deja `valores` a partir de la columna `col` (0=A)
  var f = [];
  for(var i=0;i<col;i++) f.push(null);
  return f.concat(valores);
}

/* Un RTE mínimo con el bloque de productividad en las columnas B/C/D,
   que es donde lo tenía la planilla que sirvió de modelo. */
function rteBase(colEtiqueta){
  var c = colEtiqueta;
  return [
    fila(0, ["RTE"]),
    fila(c, ["TOTAL TIEMPO DESDE INICIO EMBARQUE", 8289, "MINUTOS"]),
    fila(c, ["TOTAL TIEMPO DESDE INICIO EMBARQUE", 131.55, "HORAS"]),
    fila(c, ["TASA DE OPERACIÓN EFECTIVA", 2103, "TM/HORA"]),
    fila(c, ["TASA PROMEDIO DE EMBARQUE HORA", 1540, "TM/HORA"]),
    fila(c, ["TASA PROMEDIO DE EMBARQUE DÍA", 36953, "TM/DÍA"]),
    fila(c, ["TOTAL PESÓMETRO CORREA CT-08", 0, "TM"]),
    fila(c, ["TOTAL PESÓMETRO CORREA CT-09", 202550, "TM"]),
    fila(c, ["CALADO", 202550, "TM"])
  ];
}

/* ---------------------------------------------------------------- */
bloque("Bloque de productividad en su columna habitual (B/C/D)");
var d = I.desdeLibro(libro({RTE: rteBase(1)})).datos;
chequear("tasa de operación efectiva", d.tasaEfectiva, 2103);
chequear("tasa promedio hora",         d.tasaHora,     1540);
chequear("tasa promedio día",          d.tasaDia,      36953);
chequear("pesómetro CT-09",            d.pesometro09,  202550);
chequear("pesómetro CT-08 en cero",    d.pesometro08,  0);
chequear("calado",                     d.calado,       202550);
chequear("tonelaje toma el calado",    d.tonelaje,     202550);
chequear("origen del tonelaje",        d.origenTonelaje, "calado");
chequear("reloj: minutos pasados a horas", d.horasReloj, 138.15, 1e-9);
chequear("eventos en horas, no el mismo número", d.horasEventos, 131.55);

/* ---------------------------------------------------------------- */
bloque("El mismo bloque corrido de columna — el caso que fallaba");
// Celdas combinadas: Excel guarda el texto en la esquina superior izquierda,
// así que el rótulo aparece en A y no en B, y el valor queda más a la derecha.
var corrido = I.desdeLibro(libro({RTE: rteBase(0)})).datos;
chequear("tasa efectiva igual", corrido.tasaEfectiva, 2103);
chequear("tasa hora igual",     corrido.tasaHora,     1540);
chequear("tasa día igual",      corrido.tasaDia,      36953);
chequear("calado igual",        corrido.calado,       202550);

var lejos = I.desdeLibro(libro({RTE: [
  fila(0, ["RTE"]),
  fila(10, ["TOTAL PESÓMETRO CORREA CT-09", null, null, null, null, null, null, null, 202550, "TM"]),
  fila(10, ["CALADO", null, null, null, null, null, null, null, 198300, "TM"])
]})).datos;
chequear("valor a ocho columnas de distancia", lejos.pesometro09, 202550);
chequear("calado distinto del pesómetro",      lejos.calado,      198300);

/* ---------------------------------------------------------------- */
bloque("Etiquetas que se parecen");
// "CALADO" no puede llevarse el valor de "CALADO PUERTO": son cosas distintas.
var parecidas = I.desdeLibro(libro({RTE: [
  fila(0, ["RTE"]),
  fila(1, ["CALADO PUERTO", 3.5, "HORAS"]),
  fila(1, ["CALADO NAVE", 1.2, "HORAS"]),
  fila(1, ["CALADO", 202550, "TM"])
]})).datos;
chequear("CALADO exacto gana a CALADO PUERTO", parecidas.calado, 202550);

/* ---------------------------------------------------------------- */
bloque("Etiqueta repetida, desempatada por unidad");
// "TOTAL TIEMPO DESDE INICIO EMBARQUE" aparece dos veces y NO son lo mismo:
// una es el reloj del embarque y la otra la suma de eventos. Confundirlas
// cambia todas las tasas.
var invertido = I.desdeLibro(libro({RTE: [
  fila(0, ["RTE"]),
  fila(1, ["TOTAL TIEMPO DESDE INICIO EMBARQUE", 131.55, "HORAS"]),
  fila(1, ["TOTAL TIEMPO DESDE INICIO EMBARQUE", 8289, "MINUTOS"])
]})).datos;
chequear("horas aunque vayan primero",  invertido.horasEventos, 131.55);
chequear("minutos aunque vayan después", invertido.horasReloj,  138.15, 1e-9);

/* ---------------------------------------------------------------- */
bloque("Cuando el bloque no está, se avisa en vez de callar");
var r = I.desdeLibro(libro({RTE: [fila(0, ["RTE"]), fila(0, ["sin bloque de productividad"])]}));
chequear("tasas nulas", r.datos.tasaDia, null);
var avisoTasas = r.avisos.filter(function(a){ return a.indexOf("bloque de tasas") >= 0; });
chequear("hay aviso de tasas ausentes", avisoTasas.length, 1);
var avisoTon = r.avisos.filter(function(a){ return a.indexOf("No se pudo leer el tonelaje") >= 0; });
chequear("hay aviso de tonelaje ausente", avisoTon.length, 1);

/* ---------------------------------------------------------------- */
bloque("Sin hoja RTE no se inventa nada");
var vacio = I.desdeLibro(libro({OTRA: [["nada"]]}));
chequear("tasa día nula", vacio.datos.tasaDia, null);
chequear("no avisa de tasas si no hay hoja RTE",
  vacio.avisos.filter(function(a){ return a.indexOf("bloque de tasas") >= 0; }).length, 0);


/* ---------------------------------------------------------------- */
bloque("Un tonelaje de cero no es un tonelaje");
// Regresión: buscar la etiqueta en toda la hoja alcanza también la fila de
// detenciones "CALADO", que puede venir en cero. Ese cero ganaba la cadena
// del tonelaje (0 != null) y dejaba el embarque entero sin cálculo: tonelaje
// 0, laytime allowed 0, ningún resultado y ninguna explicación.
var conCeroYPesometro = I.desdeLibro(libro({RTE: [
  fila(0, ["RTE"]),
  fila(1, ["CALADO", 0, "HORAS"]),                          // detención en cero
  fila(1, ["TOTAL PESÓMETRO CORREA CT-09", 202550, "TM"])
]})).datos;
chequear("el cero no se toma como calado", conCeroYPesometro.calado, null);
chequear("cae al pesómetro",   conCeroYPesometro.tonelaje, 202550);
chequear("y lo dice",          conCeroYPesometro.origenTonelaje, "pesómetro CT-09");

// Cuando ambas filas existen, manda la que lleva la unidad TM.
var ambas = I.desdeLibro(libro({RTE: [
  fila(0, ["RTE"]),
  fila(1, ["CALADO", 3.5, "HORAS"]),                        // detención con horas
  fila(1, ["CALADO", 201430, "TM"])                         // draft survey
]})).datos;
chequear("gana la fila en TM, no la de horas", ambas.calado, 201430);

var todoCero = I.desdeLibro(libro({RTE: [
  fila(0, ["RTE"]),
  fila(1, ["CALADO", 0, "TM"]),
  fila(1, ["TOTAL PESÓMETRO CORREA CT-09", 0, "TM"])
]}));
chequear("sin ninguna cifra positiva, tonelaje nulo", todoCero.datos.tonelaje, null);
chequear("y se avisa",
  todoCero.avisos.filter(function(a){ return a.indexOf("No se pudo leer el tonelaje") >= 0; }).length, 1);

// El pesómetro CT-08 sí puede ser legítimamente cero: es una correa parada.
var ct08 = I.desdeLibro(libro({RTE: [
  fila(0, ["RTE"]),
  fila(1, ["TOTAL PESÓMETRO CORREA CT-08", 0, "TM"]),
  fila(1, ["TOTAL PESÓMETRO CORREA CT-09", 202550, "TM"])
]})).datos;
chequear("CT-08 en cero se conserva como cero", ct08.pesometro08, 0);

/* ---------------------------------------------------------------- */
bloque("El tonelaje que no viene del calado se advierte");
var delPesometro = I.desdeLibro(libro({RTE: [
  fila(0, ["RTE"]), fila(1, ["TOTAL PESÓMETRO CORREA CT-09", 202550, "TM"])]}));
chequear("avisa que no es el draft survey",
  delPesometro.avisos.filter(function(a){ return a.indexOf("no del calado") >= 0; }).length, 1);
var delCalado = I.desdeLibro(libro({RTE: [
  fila(0, ["RTE"]), fila(1, ["CALADO", 201430, "TM"])]}));
chequear("con calado no molesta",
  delCalado.avisos.filter(function(a){ return a.indexOf("no del calado") >= 0; }).length, 0);

/* ---------------------------------------------------------------- */
bloque("MUELLAJE: la fila de salida cambia de nombre entre libros");
/* Tres rótulos para el mismo instante en una sola temporada: "última espía"
   en la CNN-EMB-434, "despacho AAMM." en la 406/407/409/410 y "last line" en
   la 408. Lo estable no es el nombre sino el orden: la fila que sigue a la
   1ª espía dentro del bloque. */
function libroMuellaje(rotuloSalida){
  return libro({
    "PUNTA TOTORALILLO": [[]],
    "RTE": [fila(0, ["RTE"])],
    "MUELLAJE": [
      [null, "CÁLCULO DE MUELLAJE:"],
      [], [],
      ["Fecha/Hora 1a espía :", null, null, D(2026,1,2,15,10)],
      [rotuloSalida,           null, null, D(2026,1,8,11,0)],
      ["Tiempo Muellaje (horas decimales)", null, null, 139.83],
      ["Tiempo Terminal en Mantenimiento (horas decimales)", null, null, 29.4],
      ["Tiempo Nave a la gira por falta de stock  (horas decimales)"],
      ["(NWH) Net Wharfage Hours (horas)", null, null, 110.43],
      ["Eslora Nave (mts)", null, null, 299.88],
      ["Tarifa muelle (US$ metro eslora/hora)", null, null, 1.7],
      ["MUELLAJE (US$)", null, null, 56296.77]
    ]
  });
}
["Fecha/Hora ultima espia :", "Fecha/Hora despacho AAMM.:", "Fecha/Hora last line:"].forEach(function(rot){
  var d = I.desdeLibro(libroMuellaje(rot)).datos;
  chequear("salida leída con «" + rot.slice(11, 28).trim() + "»", d.ultimaEspia, "2026-01-08T11:00");
});
var conMuellaje = I.desdeLibro(libroMuellaje("Fecha/Hora despacho AAMM.:")).datos;
chequear("1ª espía al minuto exacto", conMuellaje.primeraEspia, "2026-01-02T15:10");
chequear("lee el NWH de la hoja", conMuellaje.nwhLibro, 110.43);
chequear("y su muellaje", conMuellaje.muellajeLibro, 56296.77);
chequear("eslora", conMuellaje.eslora, 299.88);

/* El contraste solo avisa cuando de verdad hay descuadre. */
var cuadra = I.desdeLibro(libroMuellaje("Fecha/Hora despacho AAMM.:"));
chequear("sin descuadre no molesta",
  cuadra.avisos.filter(function(a){ return a.indexOf("muellaje que calcula") >= 0; }).length, 0);

var malo = libro({
  "PUNTA TOTORALILLO": [[]],
  "RTE": [fila(0, ["RTE"])],
  "MUELLAJE": [
    [null, "CÁLCULO DE MUELLAJE:"], [], [],
    ["Fecha/Hora 1a espía :", null, null, D(2026,1,2,15,10)],
    ["Fecha/Hora despacho AAMM.:", null, null, D(2026,1,8,11,0)],
    ["Tiempo Muellaje (horas decimales)", null, null, 139.83],
    ["Tiempo Terminal en Mantenimiento (horas decimales)", null, null, 29.4],
    ["Tiempo Nave a la gira por falta de stock  (horas decimales)"],
    ["(NWH) Net Wharfage Hours (horas)", null, null, 110.43],
    ["Eslora Nave (mts)", null, null, 299.88],
    ["Tarifa muelle (US$ metro eslora/hora)", null, null, 1.7],
    ["MUELLAJE (US$)", null, null, 99999]          // fórmula vieja
  ]
});
chequear("con descuadre lo dice",
  I.desdeLibro(malo).avisos.filter(function(a){ return a.indexOf("muellaje que calcula") >= 0; }).length, 1);

/* ---------------------------------------------------------------- */
bloque("Fechas al minuto más cercano, no truncadas");
/* El serial de Excel es un flotante: 18:54 vuelve como 18:53:59,9. Truncarlo
   dejaba el NWH 0,01 h corto y el muellaje de la SEACON AFRICA US$ 5 bajo el
   de su propia hoja. */
var serial = libro({
  "PUNTA TOTORALILLO": [[]],
  "RTE": [fila(0, ["RTE"])],
  "MUELLAJE": [
    [null, "CÁLCULO DE MUELLAJE:"], [], [],
    ["Fecha/Hora 1a espía :", null, null, D(2026,1,9,18,54)],
    ["Fecha/Hora despacho AAMM.:", null, null, D(2026,1,15,8,0)]
  ]
});
chequear("la 1ª espía no pierde el minuto",
  I.desdeLibro(serial).datos.primeraEspia, "2026-01-09T18:54");

/* ---------------------------------------------------------------- */
bloque("Embarque cortado en dos archivos");
/* Las cifras son las de la MINERAL GUINEA de diciembre, que es el caso que
   trajo esto: el terminal cortó el RTE en el minuto 12:05 del 7 y mandó el
   resto en un archivo aparte. */
function parte(x){
  var base = {
    nave: "MN MINERAL GUINEA", codigo: "", inicioEmbarque: "", finEmbarque: "",
    tonelaje: null, origenTonelaje: "", calado: null, pesometro08: null, pesometro09: null,
    tasaEfectiva: null, tasaHora: null, tasaDia: null,
    horasReloj: null, horasEventos: null, horasTotales: null, horasOpEfectiva: null,
    primeraEspia: "", ultimaEspia: "", horasMantenimientoMuellaje: null, horasGira: 0,
    eslora: null, tarifaMuelle: null, horasMuellajeLibro: null, nwhLibro: null,
    muellajeLibro: null, deducciones: []
  };
  Object.keys(x).forEach(function(k){ base[k] = x[k]; });
  return base;
}
var uno = parte({
  codigo: "CNN-EMB 443", marca: "CNN-EMB-443.xlsx",
  inicioEmbarque: "2026-11-28T06:28", finEmbarque: "2026-12-07T12:05",
  tonelaje: 206400, origenTonelaje: "calado", calado: 206400,
  tasaEfectiva: 1467.12, tasaHora: 931.34, tasaDia: 22352.11,
  horasReloj: 221.62, horasEventos: 221.62, horasTotales: 221.62, horasOpEfectiva: 121.07,
  primeraEspia: "2026-11-28T04:03", ultimaEspia: "2026-12-08T04:30",
  horasMantenimientoMuellaje: 75.05, eslora: 299.95, tarifaMuelle: 1.7,
  horasMuellajeLibro: 240.45, nwhLibro: 165.4, muellajeLibro: 84339.94,
  deducciones: [{nombre:"Mtto. Mec.", lado:"terminal", horas:10, descuenta:true, mantenimiento:true, encontrada:true},
                {nombre:"Clima", lado:"clima", horas:4, descuenta:true, mantenimiento:false, encontrada:true}]
});
var dos = parte({
  codigo: " ", marca: "CNN-EMB-443-PT2.xlsx",
  inicioEmbarque: "2026-12-07T12:05", finEmbarque: "2026-12-08T00:14",
  horasReloj: 12.15, horasEventos: 12.15, horasTotales: 12.15, horasOpEfectiva: 6.25,
  deducciones: [{nombre:"Mtto. Mec.", lado:"terminal", horas:0.67, descuenta:true, mantenimiento:true, encontrada:true},
                {nombre:"Espera práctico", lado:"nave", horas:2.1, descuenta:true, mantenimiento:false, encontrada:true}]
});

chequear("la segunda continúa a la primera", I.esContinuacion(uno, dos), true);
chequear("y no al revés", I.esContinuacion(dos, uno), false);
/* El código de la continuación llega como un espacio, no como celda vacía:
   comparado sin normalizar parecía un código distinto y no se unía. */
chequear("un código en blanco no la descalifica",
  I.esContinuacion(uno, parte({codigo:" ", inicioEmbarque:"2026-12-07T12:05", finEmbarque:"2026-12-08T00:14"})), true);
chequear("un código propio sí: es otra recalada",
  I.esContinuacion(uno, parte({codigo:"CNN-EMB 451", inicioEmbarque:"2026-12-07T12:05", finEmbarque:"2026-12-08T00:14"})), false);
chequear("y una nave distinta también",
  I.esContinuacion(uno, parte({nave:"MN CANAL", inicioEmbarque:"2026-12-07T12:05", finEmbarque:"2026-12-08T00:14"})), false);
/* Media hora de diferencia no es un corte: son dos embarques distintos. */
chequear("el corte tiene que ser en el mismo minuto",
  I.esContinuacion(uno, parte({codigo:"", inicioEmbarque:"2026-12-07T12:35", finEmbarque:"2026-12-08T00:14"})), false);

var u = I.unirPartes([dos, uno]);          // en desorden a propósito
chequear("dos archivos, un embarque", u.length, 1);
var g = u[0];
chequear("el término de carguío es el de la segunda parte", g.finEmbarque, "2026-12-08T00:14");
chequear("el inicio sigue siendo el de la primera", g.inicioEmbarque, "2026-11-28T06:28");
chequear("las horas de reloj se suman", g.horasReloj, 233.77, 0.01);
chequear("las de eventos también", g.horasEventos, 233.77, 0.01);
chequear("y la operación efectiva", g.horasOpEfectiva, 127.32, 0.01);
chequear("el código lo pone la parte que lo trae", g.codigo, "CNN-EMB 443");
chequear("y el tonelaje también", g.tonelaje, 206400);
/* La hoja MUELLAJE de la primera parte ya cubre la estadía entera, de espía a
   espía. Sumarle el mantenimiento de la segunda lo cobraría dos veces. */
chequear("el mantenimiento del muellaje NO se suma", g.horasMantenimientoMuellaje, 75.05);
chequear("ni el muellaje en dólares", g.muellajeLibro, 84339.94);
chequear("las espías quedan como estaban", g.primeraEspia + " / " + g.ultimaEspia,
  "2026-11-28T04:03 / 2026-12-08T04:30");
/* Calculadas sobre la primera parte: tonelaje entero partido por horas a
   medias. Con el embarque completo ya no son las del libro. */
chequear("las tasas del RTE se borran", [g.tasaEfectiva, g.tasaHora, g.tasaDia].join(","), ",,");
var det = {};
g.deducciones.forEach(function(d){ det[d.nombre] = d.horas; });
chequear("las detenciones de la misma categoría se suman", det["Mtto. Mec."], 10.67, 0.001);
chequear("las que solo trae una parte entran igual", det["Espera práctico"], 2.1);
chequear("y las que solo trae la otra se conservan", det["Clima"], 4);
chequear("queda constancia de con qué se armó", (g.piezas || []).join(" + "),
  "CNN-EMB-443.xlsx + CNN-EMB-443-PT2.xlsx");

/* Tres partes: la tercera continúa a lo ya unido, no al archivo original. */
var tres = parte({codigo:"", marca:"PT3.xlsx",
  inicioEmbarque:"2026-12-08T00:14", finEmbarque:"2026-12-08T03:00",
  horasReloj:2.77, horasEventos:2.77, horasTotales:2.77, horasOpEfectiva:2, deducciones:[]});
var u3 = I.unirPartes([uno, dos, tres]);
chequear("tres archivos, un embarque", u3.length, 1);
chequear("y el reloj los suma a los tres", u3[0].horasReloj, 236.54, 0.01);

/* Dos recaladas distintas no se tocan. */
var otra = parte({nave:"MN CANAL", codigo:"CNN-EMB 451", marca:"451.xlsx",
  inicioEmbarque:"2026-12-18T08:00", finEmbarque:"2026-12-22T10:00",
  tonelaje:176720, horasReloj:98, horasEventos:98, deducciones:[]});
chequear("lo que no es continuación queda aparte", I.unirPartes([uno, dos, otra]).length, 2);


console.log("\n" + (fallas === 0 ? "TODO OK" : "HAY FALLAS") + ": " + (total - fallas) + "/" + total + " comprobaciones.");
process.exit(fallas === 0 ? 0 : 1);
