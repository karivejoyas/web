/* ============================================================
   Karivé Joyas · finalizar compra
   Mismo flujo que el carrito del catálogo, que ya funciona:
   - Transferencia: el pedido y su comprobante van al publicador (que da el
     número y manda el correo) y se registran en la base para el panel.
   - Tarjeta: se pide el link de pago a Mercado Pago, el pedido se guarda
     ANTES de ir a pagar (así nunca se pierde una venta pagada) y al volver
     se pide el número y sale el correo.
   ============================================================ */
(function () {
  'use strict';
  const $ = (s, r) => (r || document).querySelector(s);
  const raiz = $('#pago');
  if (!raiz || !window.KV) return;
  const PEND = 'kv_pedido_pendiente';
  const form = { nombre: '', correo: '', telefono: '', direccion: '', region: '', comuna: '', notas: '', entrega: 'domicilio', punto: '' };
  try { Object.assign(form, JSON.parse(localStorage.getItem('kv_datos_compra') || '{}')); } catch (e) {}
  let medio = 'mercadopago', comprobante = null, cupon = null, cuponTxt = '', cuponErr = '', enviando = false, correoAvisado = '';
  let A = {}, items = [];

  function pendGuardar(d) {
    try { localStorage.setItem(PEND, JSON.stringify(d)); } catch (e) {}
    try { document.cookie = PEND + '=' + encodeURIComponent(JSON.stringify({ total: d.total, ref: d.ref, docId: d.docId })) + ';path=/;max-age=7200;samesite=lax;secure'; } catch (e) {}
  }
  function pendLeer() {
    let d = null;
    try { d = JSON.parse(localStorage.getItem(PEND) || 'null'); } catch (e) {}
    if (d && d.pedido) return d;
    try { const m = document.cookie.match(new RegExp('(?:^|; )' + PEND + '=([^;]*)')); if (m) return Object.assign(JSON.parse(decodeURIComponent(m[1])), d || {}); } catch (e) {}
    return d;
  }
  function pendBorrar() { try { localStorage.removeItem(PEND); } catch (e) {} document.cookie = PEND + '=;path=/;max-age=0'; }

  // el regalo de bienvenida es solo para la primera compra (en este equipo; el panel avisa si el correo ya había comprado)
  const yaCompro = () => { try { return !!localStorage.getItem('kv_ya_compro'); } catch (e) { return false; } };
  function cuponRevisar(cod) {
    const r = kvCuponValidar(cod, A, subtotal(), null, form.correo);
    if (r.ok && r.cupon.bienvenida && yaCompro()) return { ok: false, error: 'Este código es solo para la primera compra 💜' };
    return r;
  }
  const subtotal = () => items.reduce((s, it) => s + KV.precioDe(it.p) * it.qty, 0);
  const descuento = () => { if (!cupon) return 0; const r = kvCuponValidar(cupon.codigo, A, subtotal(), null, form.correo); return r.ok ? r.descuento : 0; };
  const whatsapp = () => { const m = String(A.whatsapp || '+56992174480').match(/\d+/g); return m ? m.join('') : '56992174480'; };

  /* Dirección donde se despacha: la casa, o el punto Blue Express donde retira. */
  const esPunto = () => form.entrega === 'punto';
  const calleFinal = () => esPunto() ? 'Retiro en punto Blue Express: ' + String(form.punto || '').trim() : String(form.direccion || '').trim();
  /* Revisa que estén todos los datos para despachar. Devuelve el problema o ''. */
  function faltaDato() {
    const f = form;
    if (!String(f.nombre || '').trim()) return 'Escribe tu nombre y apellido.';
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(f.correo || '').trim())) return 'Revisa tu correo electrónico.';
    if (String(f.telefono || '').replace(/\D/g, '').length < 8) return 'Escribe tu teléfono (con 9 dígitos).';
    if (!f.region) return 'Elige tu región para calcular el envío.';
    if (!f.comuna) return 'Elige tu comuna.';
    if (esPunto()) {
      const pt = String(f.punto || '').trim();
      if (pt.length < 8 || !/[a-záéíóúñ]{3,}/i.test(pt)) return 'Escribe el punto Blue Express donde vas a retirar (nombre y dirección del punto). Puedes buscarlo con el botón «Buscar mi punto en Blue Express».';
    } else {
      const d = String(f.direccion || '').trim();
      if (!d) return 'Escribe tu dirección exacta (calle, número y depto o casa).';
      if (!/[a-záéíóúñ]{3,}/i.test(d)) return 'Escribe el nombre de la calle en tu dirección.';
      if (!/\d|s\/n|sin n[uú]mero/i.test(d)) return 'A tu dirección le falta el número de la calle (por ejemplo «Av. Grecia 1234»). Si no tiene número, escribe «s/n».';
    }
    return '';
  }

  // buscador oficial de Blue Express (puntos y lockers actuales)
  function urlPuntos() { return 'https://www.blue.cl/lockers-puntos/encuentra-tu-punto'; }

  function pintarError(msg) { const e = $('#pago-error'); e.textContent = msg; e.hidden = false; e.scrollIntoView({ block: 'center', behavior: 'smooth' }); }

  /* Mensaje para WhatsApp con el pedido, para quien quiere pagar por transferencia. */
  function mensajeTransferencia(total, envio, ref) {
    const f = form, base = location.origin || 'https://karivejoyas.cl';
    const lineas = ['¡Hola Karivé! Quiero pagar por transferencia este pedido' + (ref ? ' (código ' + ref + ')' : '') + ':', ''];
    items.forEach(it => {
      lineas.push('• ' + it.qty + ' × ' + (it.p.name || '') + (it.p.code ? ' (' + it.p.code + ')' : '') + ' — ' + formatCLP(KV.precioDe(it.p) * it.qty));
      if (it.p.code) lineas.push('   Ver: ' + base + '/p/' + encodeURIComponent(it.p.code) + '.html');
    });
    lineas.push('', 'Subtotal: ' + formatCLP(subtotal()));
    if (cupon && descuento()) lineas.push('Cupón ' + cupon.codigo + ': −' + formatCLP(descuento()));
    if (envio != null) lineas.push('Envío: ' + (envio ? formatCLP(envio) : 'gratis'));
    lineas.push('Total: ' + formatCLP(total), '', 'Mis datos:');
    if (f.nombre) lineas.push('Nombre: ' + String(f.nombre).trim());
    if (f.correo) lineas.push('Correo: ' + String(f.correo).trim());
    if (f.telefono) lineas.push('Teléfono: ' + String(f.telefono).trim());
    lineas.push('Entrega: ' + (esPunto() ? 'retiro en punto Blue Express' : 'a domicilio'));
    if (calleFinal()) lineas.push((esPunto() ? 'Punto: ' : 'Dirección: ') + (esPunto() ? String(f.punto || '').trim() : calleFinal()));
    if (f.comuna || f.region) lineas.push('Comuna: ' + [f.comuna, f.region].filter(Boolean).join(', '));
    if (String(f.notas || '').trim()) lineas.push('Nota: ' + String(f.notas).trim());
    return kvWaTexto(lineas.join('\n'));
  }

  // Mercado Pago, las tarjetas que acepta y las empresas de envío (Personalizar → Pago y envíos)
  const LOGOS_TARJETA = [['visa', 'Visa'], ['mastercard', 'Mastercard'], ['amex', 'American Express']];
  function logosTarjetas() {
    if (raiz.dataset.tarjetas === '0') return '';
    return '<div class="logos-pago" aria-label="Tarjetas que acepta Mercado Pago">' + LOGOS_TARJETA.map(l => '<img src="/assets/pagos/' + l[0] + '.svg" alt="' + l[1] + '" title="' + l[1] + '" width="44" height="28" loading="lazy">').join('') + '</div>';
  }
  function couriers() {
    try { return (JSON.parse(raiz.dataset.couriers || '[]') || []).filter(c => c && (c[0] || c[1])); } catch (e) { return []; }
  }
  function courier(conTexto) {
    const l = couriers();
    if (!l.length) return '';
    return '<span class="courier">' + (conTexto ? '<span>' + conTexto + '</span>' : '') + l.map(c => c[1]
      ? '<span class="courier-chip"><img src="' + escapeHtml(c[1]) + '" alt="' + escapeHtml(c[0] || 'Empresa de envío') + '" title="' + escapeHtml(c[0]) + '"></span>'
      : '<span class="courier-chip solo-nombre">' + escapeHtml(c[0]) + '</span>').join('') + '</span>';
  }
  function nombresCouriers() {
    const n = couriers().map(c => c[0]).filter(Boolean);
    return n.length > 1 ? n.slice(0, -1).join(', ') + ' o ' + n[n.length - 1] : n[0] || '';
  }

  function pintar() {
    if (!items.length) {
      raiz.innerHTML = '<div class="ok-caja"><h2>Tu carrito está vacío</h2><p>Elige tus joyas favoritas en la tienda.</p><a class="btn btn-1" href="/tienda/">Ir a la tienda</a></div>';
      return;
    }
    const sub = subtotal(), dcto = descuento(), neto = Math.max(0, sub - dcto);
    const envio = form.region ? kvEnvioCosto(form.region, neto) : null;
    const total = neto + (envio || 0);
    // cuánto falta para el envío gratis en la región elegida
    const umbral = form.region ? kvEnvioGratisDesde(window.kvEnvioTarifas, form.region) : 0;
    const falta = umbral && envio ? umbral - neto : 0;
    const nItems = items.reduce((s, it) => s + it.qty, 0);
    const mp = kvMercadoPago(A), t = kvTransferencia(A);
    const conTarjeta = medio === 'mercadopago' && mp.activo;
    const campo = (k, etq, tipo, extra) => '<label class="campo"><span>' + etq + '</span><input data-c="' + k + '" name="' + k + '" type="' + (tipo || 'text') + '" value="' + escapeHtml(form[k] || '') + '"' + (extra || '') + '></label>';
    const comunas = kvComunasDe(form.region);
    raiz.innerHTML =
      // en el celular, el resumen arriba (plegable) para ver qué y cuánto se paga
      '<details class="pago-resumen-movil"><summary><span>Ver tu pedido (' + nItems + ')</span><b>' + formatCLP(total) + '</b></summary>' +
        items.map(filaItem).join('') +
        '<div class="fila"><span>Envío</span><span>' + (envio == null ? 'elige tu región' : envio ? formatCLP(envio) : 'Gratis') + '</span></div></details>' +
      '<div class="pago-caja">' +
        '<h2>Tus datos</h2>' +
        campo('nombre', 'Nombre y apellido *', 'text', ' autocomplete="name" required') +
        '<div class="doble">' + campo('correo', 'Correo electrónico *', 'email', ' autocomplete="email" inputmode="email" spellcheck="false" autocapitalize="off" placeholder="tucorreo@ejemplo.cl" required') +
        campo('telefono', 'Teléfono *', 'tel', ' autocomplete="tel" placeholder="+56 9 1234 5678" required') + '</div>' +
        '<h2 style="margin-top:14px">Envío</h2>' + (courier() ? '<div class="envio-con">' + courier('Despachamos a todo Chile con') + '</div>' : '') +
        '<div class="entrega-op" role="radiogroup" aria-label="Cómo recibes tu pedido">' +
          '<button type="button" role="radio" aria-checked="' + !esPunto() + '" class="' + (esPunto() ? '' : 'activo') + '" data-entrega="domicilio">🏠 A domicilio</button>' +
          '<button type="button" role="radio" aria-checked="' + esPunto() + '" class="' + (esPunto() ? 'activo' : '') + '" data-entrega="punto">📦 Retiro en punto Blue Express</button></div>' +
        (esPunto()
          ? campo('punto', 'Punto Blue Express donde retiras *', 'text', ' placeholder="Nombre y dirección del punto (ej: Punto Blue, Av. Grecia 1234)" required') +
            '<a class="btn btn-2 btn-chico buscar-punto" target="_blank" rel="noopener" href="' + urlPuntos() + '">🔍 Buscar mi punto en Blue Express</a>' +
            '<small class="nota" style="display:block;margin:6px 0 10px">Se abre el buscador oficial de Blue Express: escribe tu comuna, elige un punto o locker y copia aquí su nombre y dirección. Te avisamos cuando tu pedido llegue.</small>'
          : campo('direccion', 'Dirección exacta (calle, número, depto o casa) *', 'text', ' autocomplete="address-line1" placeholder="Ej: Av. Grecia 1234, depto 56…" required') +
            '<small class="nota" style="display:block;margin:-4px 0 10px">Revisa que esté completa: con esta dirección despachamos.</small>') +
        '<div class="doble"><label class="campo"><span>Región *</span><select data-c="region" name="region"><option value="">Elige tu región</option>' +
          KV_REGIONES.map(r => '<option value="' + escapeHtml(r) + '"' + (form.region === r ? ' selected' : '') + '>' + escapeHtml(r === 'Metropolitana de Santiago' ? 'Metropolitana (RM)' : r) + ' · ' + (kvEnvioCosto(r, neto) ? formatCLP(kvEnvioCosto(r, neto)) : 'envío gratis') + '</option>').join('') + '</select></label>' +
        '<label class="campo"><span>Comuna *</span><select data-c="comuna" name="comuna"' + (comunas.length ? '' : ' disabled') + '><option value="">' + (comunas.length ? 'Elige tu comuna' : 'Primero la región') + '</option>' +
          comunas.map(c => '<option' + (form.comuna === c ? ' selected' : '') + '>' + escapeHtml(c) + '</option>').join('') + '</select></label></div>' +
        '<label class="campo"><span>Nota para tu pedido (opcional)</span><textarea data-c="notas" name="notas" rows="2" placeholder="Ej: dejar con conserjería, regalo…">' + escapeHtml(form.notas || '') + '</textarea></label>' +
        '<h2 style="margin-top:14px">Pago</h2>' +
        (conTarjeta
          ? '<div class="medio-unico"><div class="mp-cab"><img class="mp-logo" src="/assets/pagos/mercadopago.webp" alt="Mercado Pago" width="64" height="60">' +
              '<div><b>Mercado Pago</b><small>Paga con tarjeta de débito o crédito</small>' + logosTarjetas() + '</div></div>' +
              '<span>Al confirmar te llevamos a Mercado Pago para pagar de forma segura.' + (mp.prueba ? ' <b>Modo de prueba: no se cobra dinero real.</b>' : '') + '</span></div>' +
            '<a class="transf-wa" href="https://wa.me/' + whatsapp() + '?text=' + encodeURIComponent(mensajeTransferencia(total, envio)) + '" target="_blank" rel="noopener">' +
              '<b>¿Prefieres pagar por transferencia?</b><span>Escríbenos por WhatsApp con tu pedido y te damos los datos.</span></a>'
          : '<div class="transf">' + (kvTransferenciaLista(A)
              ? '<b>' + escapeHtml(t.titular) + '</b><br>' + (t.rut ? 'RUT ' + escapeHtml(t.rut) + '<br>' : '') + escapeHtml(t.banco) + (t.tipo ? ' · ' + escapeHtml(t.tipo) : '') +
                '<br>N° de cuenta <b>' + escapeHtml(t.numero) + '</b>' + (t.correo ? '<br>' + escapeHtml(t.correo) : '') +
                '<br><button type="button" class="btn btn-2" style="margin-top:10px;min-height:40px" id="copiar-transf">Copiar datos</button>'
              : 'Escríbenos por WhatsApp y te damos los datos de transferencia.') + '</div>' +
            '<label class="archivo' + (comprobante ? ' listo' : '') + '">' + (comprobante ? '✓ Comprobante adjunto (toca para cambiarlo)' : '📎 Adjunta la foto o captura de tu transferencia *') +
            '<input type="file" accept="image/*" id="comprobante" hidden></label>') +
        '<div class="error-caja" id="pago-error" hidden></div>' +
        '<button type="button" class="btn btn-1 btn-bloque" id="confirmar" style="margin-top:14px"' + (enviando ? ' disabled' : '') + '>' +
          (enviando ? 'Enviando…' : conTarjeta ? 'Pagar ' + formatCLP(total) + ' con tarjeta' : 'Confirmar pedido por ' + formatCLP(total)) + '</button>' +
        '<p class="seguir-abajo"><a href="/tienda/">← Seguir comprando</a></p>' +
        (conTarjeta ? '<p class="pago-seguro">🔒 Pago protegido por Mercado Pago: los datos de tu tarjeta los ingresas en Mercado Pago, no en esta web.</p>' : '') +
        '<p class="nota" style="margin-top:10px">Al comprar aceptas nuestra <a href="/devoluciones.html">política de cambios</a> (no hay cambios ni devoluciones por arrepentimiento; si hay un problema, lo vemos contigo) y la <a href="/privacidad.html">de privacidad</a>.</p>' +
      '</div>' +
      '<aside class="pago-caja"><div class="pedido-cab"><h2>Tu pedido</h2><a class="seguir-comprando" href="/tienda/">← Seguir comprando</a></div>' +
        items.map(filaItem).join('') +
        '<div class="cupon"><input id="cupon" placeholder="Código de descuento" value="' + escapeHtml(cuponTxt) + '" autocomplete="off">' +
          (cupon ? '<button type="button" class="btn btn-2" id="cupon-quitar">Quitar</button>' : '<button type="button" class="btn btn-2" id="cupon-aplicar">Aplicar</button>') + '</div>' +
        (cuponErr ? '<div class="cupon-msg error">' + escapeHtml(cuponErr) + '</div>' : '') +
        (cupon ? (function () { const rv = cuponRevisar(cupon.codigo); return rv.ok ? '<div class="cupon-msg ok">✓ ' + escapeHtml(cupon.codigo) + ': ' + escapeHtml(kvCuponTexto(cupon)) + (cupon.bienvenida ? ' · solo con ' + escapeHtml(String(form.correo || '').trim()) : '') + '</div>' : '<div class="cupon-msg error">' + escapeHtml(rv.error) + '</div>'; })() : '') +
        '<div class="fila"><span>Subtotal</span><span>' + formatCLP(sub) + '</span></div>' +
        (dcto ? '<div class="fila"><span>Descuento</span><span>−' + formatCLP(dcto) + '</span></div>' : '') +
        '<div class="fila"><span>Envío' + (form.region ? (form.region === KV_REGION_RM ? ' (RM)' : ' (regiones)') : '') + '</span><span>' + (envio == null ? 'elige tu región' : envio ? formatCLP(envio) : 'Gratis 🎉') + '</span></div>' +
        (falta > 0 ? '<div class="cupon-msg ok">Agrega ' + formatCLP(falta) + ' más y tu envío es <b>gratis</b>. <a href="/tienda/">Seguir comprando</a></div>' : '') +
        '<div class="fila total"><span>Total</span><span>' + formatCLP(total) + '</span></div>' +
        '<ul class="lista-confianza"><li>🚚 ' + (nombresCouriers() ? 'Despacho a todo Chile con ' + escapeHtml(nombresCouriers()) : 'Despacho a todo Chile desde Santiago') + '</li><li>💬 ¿Dudas? <a href="https://wa.me/' + whatsapp() + '">Escríbenos por WhatsApp</a></li></ul>' +
      '</aside>';
    conectar();
  }

  // fila de un producto del pedido, con − / + y «Quitar»
  function filaItem(it) {
    return '<div class="resumen-item"><img src="' + escapeHtml(it.p.img) + '" alt="" width="56" height="56"><div>' + escapeHtml(it.p.name) +
      '<br><small class="nota">' + formatCLP(KV.precioDe(it.p)) + ' c/u</small>' +
      '<div class="resumen-cant"><div class="cantidad cantidad-chica"><button type="button" data-cant="-1" data-id="' + it.p.id + '" aria-label="Quitar uno">−</button><span>' + it.qty + '</span>' +
      '<button type="button" data-cant="1" data-id="' + it.p.id + '" aria-label="Agregar uno">+</button></div>' +
      '<button type="button" class="carro-quitar" data-cant="0" data-id="' + it.p.id + '">Quitar</button></div></div>' +
      '<b>' + formatCLP(KV.precioDe(it.p) * it.qty) + '</b></div>';
  }
  async function cambiarCantidad(id, d) {
    const r = await KV.carroCambiar(id, d);
    if (r && r.aviso) KV.aviso(r.aviso);
    items = await KV.carroItems();
    if (!items.length) { location.reload(); return; }
    const abierto = !!raiz.querySelector('.pago-resumen-movil[open]');
    pintar();
    if (abierto) { const dm = raiz.querySelector('.pago-resumen-movil'); if (dm) dm.open = true; }
  }

  function conectar() {
    raiz.querySelectorAll('[data-cant]').forEach(b => b.addEventListener('click', () => cambiarCantidad(b.dataset.id, parseInt(b.dataset.cant, 10))));
    // si cambia el correo con un código de bienvenida puesto, se vuelve a revisar
    const correoIn = raiz.querySelector('[data-c="correo"]');
    if (correoIn) correoIn.addEventListener('change', () => { if (cupon) pintar(); });
    // el mensaje de WhatsApp se arma al tocarlo, con lo último que se escribió
    const tw = raiz.querySelector('.transf-wa');
    if (tw) tw.addEventListener('click', (ev) => {
      const falta = faltaDato();
      if (falta) { ev.preventDefault(); pintarError('Para pagar por transferencia primero completa tus datos de envío: ' + falta); return; }
      const env = form.region ? kvEnvioCosto(form.region, Math.max(0, subtotal() - descuento())) : null;
      const ref = pedidoEspera(env);
      tw.href = 'https://wa.me/' + whatsapp() + '?text=' + encodeURIComponent(mensajeTransferencia(Math.max(0, subtotal() - descuento()) + (env || 0), env, ref));
    });
    raiz.querySelectorAll('[data-c]').forEach(n => n.addEventListener(n.tagName === 'SELECT' ? 'change' : 'input', () => {
      form[n.dataset.c] = n.value;
      try { localStorage.setItem('kv_datos_compra', JSON.stringify(form)); } catch (e) {}
      guardarContacto();
      if (n.dataset.c === 'region') { if (kvComunasDe(n.value).indexOf(form.comuna) < 0) form.comuna = ''; pintar(); }
      const bp = raiz.querySelector('.buscar-punto'); if (bp) bp.href = urlPuntos();
    }));
    raiz.querySelectorAll('[data-medio]').forEach(b => b.addEventListener('click', () => { medio = b.dataset.medio; pintar(); }));
    raiz.querySelectorAll('[data-entrega]').forEach(b => b.addEventListener('click', () => {
      form.entrega = b.dataset.entrega;
      try { localStorage.setItem('kv_datos_compra', JSON.stringify(form)); } catch (e) {}
      pintar();
    }));
    const cp = $('#copiar-transf');
    if (cp) cp.addEventListener('click', () => {
      const t = kvTransferencia(A);
      try { navigator.clipboard.writeText([t.titular, t.rut ? 'RUT: ' + t.rut : '', t.banco, t.tipo, t.numero, t.correo].filter(Boolean).join('\n')); cp.textContent = '✓ Copiados'; } catch (e) {}
    });
    const ci = $('#cupon'); if (ci) ci.addEventListener('input', e => { cuponTxt = e.target.value; });
    const ca = $('#cupon-aplicar');
    if (ca) ca.addEventListener('click', () => {
      const r = cuponRevisar(cuponTxt);
      if (r.ok) { cupon = r.cupon; cuponErr = ''; cuponTxt = kvCuponNormalizar(cuponTxt); } else { cupon = null; cuponErr = r.error; }
      pintar();
    });
    const cq = $('#cupon-quitar'); if (cq) cq.addEventListener('click', () => { cupon = null; cuponTxt = ''; cuponErr = ''; pintar(); });
    const comp = $('#comprobante');
    if (comp) comp.addEventListener('change', e => { const f = e.target.files && e.target.files[0]; if (f) kvCompressPhoto(f, d => { comprobante = d; pintar(); }, 1100, 0.8); });
    $('#confirmar').addEventListener('click', enviar);
  }

  /* Quien prefiere transferencia y escribe por WhatsApp: si ya puso sus datos, el
     pedido queda guardado «en espera de transferencia» en el panel, con un código
     que va en el mensaje. Si vuelve a tocar el botón con el mismo carrito, no se
     duplica. Devuelve el código (o '' si faltan datos). */
  const ESPERA = 'kv_pedido_espera';
  function pedidoEspera(envio) {
    const f = form;
    if (faltaDato() || envio == null) return '';
    const sub = subtotal(), dcto = descuento();
    const pedido = {
      cliente: { nombre: f.nombre.trim(), correo: f.correo.trim(), telefono: f.telefono.trim() },
      direccion: { calle: calleFinal(), comuna: f.comuna, region: f.region },
      items: items.map(it => ({ id: it.p.id, code: it.p.code || '', name: it.p.name || '', precio: KV.precioDe(it.p), qty: it.qty })),
      subtotal: sub, cupon: dcto > 0 ? { codigo: cupon.codigo, descuento: dcto } : null,
      envio: { region: f.region, costo: envio }, total: Math.max(0, sub - dcto) + envio,
      notas: (f.notas || '').trim(), medioPago: 'transferencia', origen: 'web'
    };
    const firma = JSON.stringify([pedido.cliente, pedido.direccion, pedido.items, pedido.cupon, pedido.envio, pedido.notas]);
    let prev = null; try { prev = JSON.parse(localStorage.getItem(ESPERA) || 'null'); } catch (e) {}
    if (prev && prev.firma === firma && prev.ref) return prev.ref;
    const ref = 'W-' + Date.now().toString(36).slice(-3).toUpperCase() + Math.random().toString(36).slice(2, 4).toUpperCase();
    try { localStorage.setItem(ESPERA, JSON.stringify({ firma: firma, ref: ref })); } catch (e) {}
    KV.fsCrear('catalog/pedidos/items', Object.assign({}, pedido, {
      num: 0, estado: 'nuevo', fecha: new Date().toISOString(), comprobante: '', pagoEstado: 'esperando-pago', pagoRef: ref, pagoId: '',
      courier: '', tracking: '', trackingUrl: '' }))
      .then(() => { if (KV.visita) KV.visita({ pedidoWhatsapp: ref }); })
      .catch(e => { console.warn('No se pudo dejar el pedido en espera:', e); try { localStorage.removeItem(ESPERA); } catch (e2) {} });
    return ref;
  }

  /* Si alcanza a escribir sus datos y no termina, el panel puede ayudarte a
     recuperar el carrito (Pedidos → Carritos abandonados). */
  let contactoT = null, contactoUlt = '';
  function guardarContacto() {
    clearTimeout(contactoT);
    contactoT = setTimeout(() => {
      const mail = String(form.correo || '').trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail) || !KV.visita) return;
      const firma = mail + '|' + (form.nombre || '') + '|' + (form.telefono || '');
      if (firma === contactoUlt) return;
      contactoUlt = firma;
      KV.visita({ contacto: { nombre: String(form.nombre || '').trim(), correo: mail, telefono: String(form.telefono || '').trim() } });
    }, 900);
  }

  async function enviar() {
    if (enviando) return;
    const f = form;
    const falta = faltaDato();
    if (falta) return pintarError(falta);
    const sug = kvCorreoOjo(f.correo);
    if (sug && correoAvisado !== f.correo.trim()) { correoAvisado = f.correo.trim(); return pintarError('¿Quisiste poner ' + sug + '? Si tu correo está bien, vuelve a tocar el botón: ahí te llega tu pedido.'); }
    const conTarjeta = medio === 'mercadopago' && kvMercadoPago(A).activo;
    if (!conTarjeta && !comprobante) return pintarError('Adjunta el comprobante de tu transferencia para confirmar el pedido.');
    const url = String(A.igPubUrl || '').trim();
    if (!url) return pintarError('Por ahora no podemos recibir pedidos en línea. Escríbenos por WhatsApp 💜');

    // precios y stock al día justo antes de cobrar
    items = await KV.carroItems();
    if (!items.length) { pintar(); return; }
    const sub = subtotal(), dcto = descuento(), envio = kvEnvioCosto(f.region, Math.max(0, sub - dcto));
    const pedido = {
      cliente: { nombre: f.nombre.trim(), correo: f.correo.trim(), telefono: f.telefono.trim() },
      direccion: { calle: calleFinal(), comuna: f.comuna, region: f.region },
      items: items.map(it => ({ id: it.p.id, code: it.p.code || '', name: it.p.name || '', precio: KV.precioDe(it.p), qty: it.qty })),
      subtotal: sub, cupon: dcto > 0 ? { codigo: cupon.codigo, descuento: dcto } : null,
      envio: { region: f.region, costo: envio }, total: Math.max(0, sub - dcto) + envio,
      notas: (f.notas || '').trim(), medioPago: conTarjeta ? 'mercadopago' : 'transferencia', origen: 'web'
    };
    enviando = true; pintar();

    if (conTarjeta) {
      const ref = 'kv-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
      const conRef = Object.assign({}, pedido, { pagoRef: ref });
      try {
        const rp = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ accion: 'mp-preferencia', pedido: conRef, referencia: ref, volverA: location.origin + location.pathname }) });
        const dp = await rp.json();
        if (!dp || !dp.ok || !dp.url) throw new Error((dp && dp.error) || 'No se pudo iniciar el pago');
        // el pedido se guarda antes de ir a pagar; si la base no responde se sigue
        // igual (al volver de Mercado Pago el pedido llega por correo con el número)
        let docId = '';
        try {
          docId = await KV.fsCrear('catalog/pedidos/items', Object.assign({}, conRef, {
            num: 0, estado: 'nuevo', fecha: new Date().toISOString(), comprobante: '',
            pagoEstado: 'esperando-pago', pagoRef: ref, pagoId: '', courier: '', tracking: '', trackingUrl: '' }));
        } catch (e) { console.warn('No se pudo guardar el pedido en la base antes de pagar:', e); }
        pendGuardar({ total: pedido.total, ref: ref, docId: docId, pedido: conRef });
        location.href = dp.url;
      } catch (err) {
        enviando = false; pintar();
        pintarError('No pudimos iniciar el pago con tarjeta (' + err.message + '). Inténtalo de nuevo, o escríbenos por WhatsApp para pagar por transferencia 💜');
      }
      return;
    }

    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ accion: 'pedido', pedido: pedido, comprobante: comprobante.split(',')[1] || '' }) });
      const d = await r.json();
      if (!d || !d.ok || !d.num) throw new Error((d && d.error) || 'No se pudo registrar el pedido');
      try {
        await KV.fsCrear('catalog/pedidos/items', Object.assign({}, pedido, { num: d.num, estado: 'nuevo', fecha: new Date().toISOString(),
          comprobante: comprobante, courier: '', tracking: '', trackingUrl: '' }));
      } catch (e2) { console.warn('El pedido llegó por correo; no se pudo registrar en la base:', e2); }
      KV.vaciarCarro();
      listo(d.num, pedido.total);
    } catch (err) {
      enviando = false; pintar();
      pintarError('No pudimos enviar tu pedido (' + err.message + '). Revisa tu conexión e intenta de nuevo, o escríbenos por WhatsApp 💜');
    }
  }

  function listo(num, total) {
    if (window.fbq) try { fbq('track', 'Purchase', { value: Number(total) || 0, currency: 'CLP', content_type: 'product', content_ids: items.map(it => it.p.code) }); } catch (e) {}
    try { localStorage.setItem('kv_ya_compro', '1'); localStorage.removeItem('kv_cupon_auto'); } catch (e) {}
    if (KV.visita) KV.visita({ hizoPedido: true });
    const txt = 'Hola Karivé 💜 ' + (form.nombre ? 'Soy ' + form.nombre.trim() + ', acabo' : 'Acabo') + ' de hacer ' + (num ? 'el pedido #' + num : 'un pedido') +
      (total ? ' por ' + formatCLP(total) : '') + ' en la web. ¡Quedo atenta!';
    raiz.innerHTML = '<div class="ok-caja" style="grid-column:1/-1"><div class="antetitulo">Pedido recibido</div>' +
      '<div class="ok-num">' + (num ? 'Pedido #' + num : '¡Listo!') + '</div>' +
      '<p>¡Gracias por tu compra! 💜 Te enviamos un correo de confirmación.<br>Cuando verifiquemos el pago preparamos tu pedido y te avisamos cuando vaya en camino.</p>' +
      (num ? '<p>Puedes ver en qué va tu pedido cuando quieras en <a href="/mi-pedido.html?n=' + encodeURIComponent(num) + (form.correo ? '&c=' + encodeURIComponent(form.correo.trim()) : '') + '"><b>Mi pedido</b></a> (con tu número y tu correo).</p>' : '') +
      '<p><a class="btn btn-wa" href="https://wa.me/' + whatsapp() + '?text=' + encodeURIComponent(kvWaTexto(txt)) + '">Avisar también por WhatsApp</a></p>' +
      '<a class="btn btn-2" href="/">Volver al inicio</a></div>';
  }

  /* vuelta desde Mercado Pago (?pago=ok|pendiente|error). La URL NO prueba el
     pago: el pedido queda "por verificar" y el panel lo confirma. */
  async function vueltaPago() {
    const estado = new URLSearchParams(location.search).get('pago');
    if (!estado) return false;
    const pend = pendLeer();
    history.replaceState(null, '', location.pathname);
    pendBorrar();
    if (estado === 'ok') {
      KV.vaciarCarro();
      listo(0, pend && pend.total);
      if (pend && pend.pedido && A.igPubUrl) {
        try {
          const r = await fetch(A.igPubUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({ accion: 'pedido', pedido: pend.pedido, comprobante: '' }) });
          const d = await r.json();
          if (d && d.ok && d.num) {
            listo(d.num, pend.total);
            if (pend.docId) KV.fsActualizar('catalog/pedidos/items/' + pend.docId, { num: d.num }).catch(e => console.warn(e));
          }
        } catch (e) { console.warn('No se pudo pedir el número del pedido:', e); }
      }
      return true;
    }
    KV.aviso(estado === 'pendiente' ? 'Tu pago quedó pendiente en Mercado Pago. Si se aprueba te avisamos 💜' : 'El pago no se completó. Puedes intentar de nuevo, o escríbenos por WhatsApp para pagar por transferencia 💜');
    return false;
  }

  (async () => {
    raiz.innerHTML = '<p class="vacio" style="grid-column:1/-1">Cargando tu carrito…</p>';
    try { A = await KV.ajustes(); } catch (e) { A = {}; }
    if (await vueltaPago()) return;
    items = await KV.carroItems();
    if (items.length && window.fbq) try { fbq('track', 'InitiateCheckout', { value: subtotal(), currency: 'CLP', num_items: items.reduce((s, it) => s + it.qty, 0), content_ids: items.map(it => it.p.code), content_type: 'product' }); } catch (e) {}
    // código guardado (regalo de bienvenida): se aplica solo
    try {
      const auto = localStorage.getItem('kv_cupon_auto'), autoCorreo = localStorage.getItem('kv_bienv_correo');
      if (auto && autoCorreo && !String(form.correo || '').trim()) form.correo = autoCorreo;
      if (auto && !cupon && items.length) { const r = cuponRevisar(auto); if (r.ok) { cupon = r.cupon; cuponTxt = kvCuponNormalizar(auto); } }
    } catch (e) {}
    // vista previa del panel (Personalizar): pedido de ejemplo, sin tocar el carrito
    if (!items.length && window.top !== window && /[?&]vista\b/.test(location.search)) {
      const lista = await KV.productos();
      items = lista.filter(p => kvEnStock(p)).slice(0, 2).map(p => ({ p: p, qty: 1 }));
      form.region = form.region || KV_REGION_RM;
    }
    pintar();
  })();
  // el panel avisa cuando cambia el logo de envío o los de tarjetas
  window.addEventListener('kv-pago-repintar', () => { if (items.length) pintar(); });
})();
