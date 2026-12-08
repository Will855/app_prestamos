import crypto from 'crypto';
import { config } from '../config/env.js';
import { query } from '../config/db.js';
import { emailService, escapeHtml } from './emailService.js';
import { frappeService } from './frappeService.js';
import { bcvService } from './bcvService.js';
import { AppError } from '../middlewares/errorHandler.js';

/**
 * Cliente de Binance Pay.
 *
 * MODULO PREPARADO PARA PRODUCCION, SIN CREDENCIALES.
 *
 * Binance Pay ofrece dos modos de integracion:
 *
 *   1. Trade API (el que usa este modulo): el servidor llama a Binance con
 *      `apiKey` + `secretKey`, Binance devuelve el `prepayId` real y el
 *      `checkoutUrl` con la que se construye el QR. Es el unico modo que
 *      permite confirmar el pago de forma autoritativa.
 *
 *   2. Merchant (solo firma local): permite construir la URL firmada sin
 *      llamar a Binance, pero NO entrega un prepayId valido ni confirma el
 *      pago. Se conserva el algoritmo de firma porque es util para el
 *      modo Merchant, pero el flujo de produccion usa el modo 1.
 *
 * COMPORTAMIENTO SIN CREDENCIALES:
 *   - `createOrder` devuelve 503 con un mensaje explicito. NUNCA devuelve un
 *     QR inventado: un QR que no existe en Binance hace que el usuario
 *     pague a un destino equivocado o a ninguno.
 *   - `createPayout` devuelve 501 (No Implementado). NUNCA devuelve un
 *     exito falso: un payout que dice "salio tu dinero" sin moverlo es un
 *     peligro para el usuario y para la plataforma.
 *
 * Cuando lleguen las credenciales, solo hay que rellenar el .env:
 *   BINANCE_PAY_API_KEY=
 *   BINANCE_PAY_SECRET_KEY=
 *   BINANCE_PAY_MERCHANT_ID=
 *   BINANCE_PAY_ENABLED=true
 */

export interface BinanceOrderRequest {
  /** Monto TOTAL a cobrar (base + IGTF). El backend desglosa el IGTF. */
  amount: number;
  currency?: string; // USDT | USDC
  orderId?: string;
  description?: string;
  profileId: string;
  loanId?: string;
  installmentId?: string;
}

export interface BinanceWebhookPayload {
  bizType: string;
  bizId: string;
  bizStatus: 'PAY_SUCCESS' | 'PAY_CLOSED';
  data: string; // JSON string con merchantTradeNo, prepayId, totalFee...
}

export interface BinancePayoutRequest {
  profileId: string;
  recipientType: 'UID' | 'PAY_ID' | 'EMAIL';
  recipientValue: string;
  amount: number;
  note?: string;
}

/** Respuesta del endpoint de creacion de orden de Binance Pay. */
export interface BinanceCreateOrderResponse {
  prepayId: string;
  merchantTradeNo: string;
  checkoutUrl: string;
  qrContent: string;
  deepLink: string;
  amount: string;
  currency: string;
  expireTime: number;
}

/**
 * Respuesta cruda de la API de Binance Pay.
 */
interface BinanceApiResponse {
  code: string;
  message: string;
  data?: {
    prepayId?: string;
    merchantTradeNo?: string;
    transactionId?: string;
    payMoney?: string;
    currency?: string;
    expireTime?: number;
    returnUrl?: string;
  };
  requestId?: string;
}

/**
 * Indica si el modulo tiene credenciales reales configuradas.
 *
 * Los valores por defecto del .env son marcadores de demostracion
 * ("ubii_binance_key_demo"), NO credenciales validas.
 */
export function isBinanceConfigured(): boolean {
  const { apiKey, secretKey, merchantId, enabled } = config.binance;
  return Boolean(
    enabled &&
      apiKey &&
      secretKey &&
      merchantId &&
      !apiKey.includes('demo') &&
      !secretKey.includes('demo') &&
      !merchantId.includes('demo')
  );
}

/**
 * Error de negocio con codigo HTTP propio, para que la UI pueda
 * distinguir "no hay credenciales" de "Binance rechazo la operacion".
 */
export class BinanceNotConfiguredError extends AppError {
  constructor(message: string) {
    super(message, 503);
    this.name = 'BinanceNotConfiguredError';
  }
}

export const binanceService = {
  /**
   * Indica si la pasarela esta operativa.
   */
  isConfigured(): boolean {
    return isBinanceConfigured();
  },

  /**
   * Crea una orden de cobro en Binance Pay.
   *
   * Con credenciales: llama a la Trade API de Binance y devuelve el
   * `prepayId` y el `checkoutUrl` reales.
   *
   * Sin credenciales: devuelve 503. El flujo de la PWA debe mostrar que la
   * pasarela no esta disponible y ofrecer el metodo alternativo (pago
   * movil / transferencia), nunca un QR que no exista.
   */
  async createOrder(request: BinanceOrderRequest): Promise<BinanceCreateOrderResponse> {
    const amount = Number(request.amount.toFixed(2));
    const currency = request.currency || 'USDT';

    if (isNaN(amount) || amount <= 0) {
      throw new AppError('El monto debe ser mayor a 0.', 400);
    }

    if (!['USDT', 'USDC'].includes(currency)) {
      throw new AppError('Moneda no soportada por Binance Pay: use USDT o USDC.', 400);
    }

    if (request.installmentId) {
      const instRes = await query(
        `SELECT i.id, i.loan_id, i.status, COALESCE(i.amount_due, i.amount) AS effective_due, l.profile_id
           FROM public.ubii_installments i
           JOIN public.ubii_loans l ON l.id = i.loan_id
          WHERE i.id = $1`,
        [request.installmentId]
      );
      if (instRes.rowCount === 0) {
        throw new AppError('La cuota indicada no existe.', 404);
      }
      const inst = instRes.rows[0];
      if (inst.profile_id !== request.profileId) {
        throw new AppError('No tiene permisos para generar ordenes de pago sobre cuotas de otro usuario.', 403);
      }
      if (inst.status === 'paid') {
        throw new AppError('Esta cuota ya fue liquidada en su totalidad.', 409);
      }

      const igtfPercent = await bcvService.getIgtfRate();
      const igtfRate = igtfPercent / 100.0;
      const baseAmount = Number((amount / (1 + igtfRate)).toFixed(2));
      const effectiveDue = Number(inst.effective_due);

      if (baseAmount <= 0 || baseAmount > effectiveDue + 0.01) {
        throw new AppError(
          `El monto base calculado ($${baseAmount.toFixed(2)}) excede el saldo pendiente de la cuota ($${effectiveDue.toFixed(2)}).`,
          400
        );
      }
    } else if (amount < 1.0) {
      throw new AppError('El monto minimo de recarga por Binance Pay es $1.00 USDT.', 400);
    }

    if (!isBinanceConfigured()) {
      throw new BinanceNotConfiguredError(
        'La pasarela Binance Pay no esta habilitada en esta instalacion. ' +
          'Configure BINANCE_PAY_API_KEY, BINANCE_PAY_SECRET_KEY y BINANCE_PAY_MERCHANT_ID ' +
          'para habilitarla, o utilice pago movil o transferencia bancaria.'
      );
    }

    const merchantTradeNo =
      request.orderId || `UBII_BP_${Date.now()}_${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

    const payload = {
      merchantTradeNo,
      merchantId: config.binance.merchantId,
      goodsType: 'UG',
      orderType: 'TRADE',
      currency,
      amount: amount.toFixed(2),
      description: request.description || 'Pago de cuota Ubii Lending',
      // El backend decide la URL de retorno: el usuario vuelve a la app.
      returnUrl: config.binance.returnUrl,
    };

    const apiResponse = await this.callTradeApi('/binancepay/v1/merchant/trade/order', payload);

    if (!apiResponse.data?.prepayId) {
      throw new AppError(
        `Binance no devolvio un prepayId valido: ${apiResponse.message || 'respuesta vacia'}`,
        502
      );
    }

    const prepayId = apiResponse.data.prepayId;
    const checkoutUrl =
      apiResponse.data.returnUrl ||
      `https://pay.binance.com/checkout?prepayId=${prepayId}&merchantTradeNo=${merchantTradeNo}`;

    // Deep link para abrir el checkout dentro de la app de Binance.
    const deepLink = `binance://pay?prepayId=${prepayId}&merchantTradeNo=${merchantTradeNo}`;

    const expireTime = apiResponse.data.expireTime || Date.now() + 15 * 60 * 1000;

    // La orden se persiste con el desglose de IGTF calculado por la RPC.
    await this.persistOrder(request, merchantTradeNo, prepayId, checkoutUrl, amount, currency);

    return {
      prepayId,
      merchantTradeNo,
      checkoutUrl,
      qrContent: checkoutUrl,
      deepLink,
      amount: amount.toFixed(2),
      currency,
      expireTime,
    };
  },

  /**
   * Llama a la Trade API de Binance con firma HMAC-SHA256.
   *
   * La firma se calcula sobre el cuerpo JSON exacto que se envia, con el
   * timestamp en milisegundos. Binance la verifica en su lado, asi que
   * cualquier diferencia de serializacion rompe la llamada.
   */
  async callTradeApi(
    path: string,
    payload: Record<string, unknown>
  ): Promise<BinanceApiResponse> {
    const timestamp = Date.now().toString();
    const body = JSON.stringify(payload);
    const signature = this.signRequest(timestamp, body);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);

    try {
      const res = await fetch(`https://api.binance.com${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-BX-APIKEY': config.binance.apiKey,
          'X-BX-TIMESTAMP': timestamp,
          'X-BX-SIGNATURE': signature,
        },
        body,
        signal: controller.signal,
      });

      const text = await res.text();

      let parsed: BinanceApiResponse;
      try {
        parsed = JSON.parse(text) as BinanceApiResponse;
      } catch {
        throw new AppError(
          `Binance devolvio una respuesta no interpretable (HTTP ${res.status}): ${text.slice(0, 200)}`,
          502
        );
      }

      if (!res.ok || (parsed.code && parsed.code !== '000000' && !parsed.data?.prepayId)) {
        throw new AppError(
          `Binance rechazo la operacion: ${parsed.message || `HTTP ${res.status}`}`,
          502
        );
      }

      return parsed;
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      if (err?.name === 'AbortError') {
        throw new AppError('Binance Pay no respondio a tiempo.', 504);
      }
      throw new AppError(`No se pudo contactar con Binance Pay: ${err.message}`, 502);
    } finally {
      clearTimeout(timeout);
    }
  },

  /**
   * Firma HMAC-SHA256 del cuerpo de la peticion.
   */
  signRequest(timestamp: string, body: string): string {
    return crypto
      .createHmac('sha256', config.binance.secretKey)
      .update(`${timestamp}${body}`)
      .digest('hex');
  },

  /**
   * Persiste la orden en PostgreSQL.
   *
   * La RPC calcula el desglose de IGTF: `amount` es el total cobrado y
   * `base_amount_usd` es lo que se amortiza (sin impuesto).
   */
  async persistOrder(
    request: BinanceOrderRequest,
    tradeNo: string,
    prepayId: string,
    checkoutUrl: string,
    amount: number,
    currency: string
  ): Promise<string | undefined> {
    let resolvedLoanId = request.loanId;

    if (!resolvedLoanId && request.installmentId) {
      const instRes = await query(
        `SELECT loan_id FROM public.ubii_installments WHERE id = $1`,
        [request.installmentId]
      );
      if (instRes.rowCount && instRes.rows[0]) {
        resolvedLoanId = instRes.rows[0].loan_id;
      }
    }

    const orderType = request.installmentId ? 'loan_repayment' : 'deposit';

    const dbRes = await query(
      `SELECT public.create_ubii_binance_order($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) as result`,
      [
        request.profileId,
        orderType,
        amount,
        currency,
        resolvedLoanId || null,
        request.installmentId || null,
        tradeNo,
        prepayId,
        checkoutUrl,
        null,
        checkoutUrl,
      ]
    );

    return dbRes.rows[0]?.result?.orderId;
  },

  /**
   * Obtiene el estado de una orden.
   *
   * La fuente de verdad es PostgreSQL (la actualiza el webhook). La API de
   * Binance se consulta como refuerzo cuando la orden sigue pendiente.
   */
  async getOrderStatus(orderId: string): Promise<any> {
    if (!orderId) {
      throw new AppError('orderId es requerido.', 400);
    }

    const dbRes = await query(
      `SELECT id, profile_id, merchant_trade_no, prepay_id, order_type, loan_id, installment_id,
              currency, amount, base_amount_usd, igtf_amount_usd, igtf_rate_percent,
              status, qr_content, checkout_url, expires_at, paid_at, confirmed_at,
              failure_reason, created_at, updated_at
         FROM public.ubii_binance_orders
        WHERE merchant_trade_no = $1 OR id::text = $1
        LIMIT 1`,
      [orderId]
    );

    if (dbRes.rowCount === 0) {
      throw new AppError('Orden de Binance Pay no encontrada.', 404);
    }

    const order = dbRes.rows[0];

    // Si ya esta resuelta, no hay que preguntar a Binance.
    if (order.status !== 'INITIAL' && order.status !== 'PENDING') {
      return {
        orderId: order.merchant_trade_no,
        profileId: order.profile_id,
        prepayId: order.prepay_id,
        status: order.status,
        amount: Number(order.amount),
        baseAmountUSD: Number(order.base_amount_usd),
        igtfAmountUSD: Number(order.igtf_amount_usd),
        currency: order.currency,
        expiresAt: order.expires_at,
        paidAt: order.paid_at,
        failureReason: order.failure_reason,
        checkoutUrl: order.checkout_url,
        qrContent: order.qr_content,
      };
    }

    // Orden vencida: se marca y se informa.
    if (order.expires_at && new Date(order.expires_at).getTime() < Date.now()) {
      await query(`SELECT public.expire_ubii_binance_orders()`);

      const refreshed = await query(
        `SELECT status, failure_reason FROM public.ubii_binance_orders WHERE id = $1`,
        [order.id]
      );

      return {
        orderId: order.merchant_trade_no,
        profileId: order.profile_id,
        prepayId: order.prepay_id,
        status: refreshed.rows[0]?.status || 'EXPIRED',
        amount: Number(order.amount),
        baseAmountUSD: Number(order.base_amount_usd),
        igtfAmountUSD: Number(order.igtf_amount_usd),
        currency: order.currency,
        expiresAt: order.expires_at,
        failureReason: refreshed.rows[0]?.failure_reason || 'La orden expiro.',
        checkoutUrl: order.checkout_url,
        qrContent: order.qr_content,
      };
    }

    // Pendiente: se consulta a Binance para accelerar la confirmacion.
    // Si falla, se devuelve el estado local (el webhook actualizara la BD).
    if (isBinanceConfigured()) {
      try {
        const apiResponse = await this.queryOrderStatus(order.merchant_trade_no);
        if (apiResponse.data?.status && apiResponse.data.status !== 'INITIAL') {
          await query(
            `SELECT public.process_binance_payment($1, $2, $3)`,
            [order.merchant_trade_no, apiResponse.data.status, JSON.stringify(apiResponse)]
          );
        }
      } catch (err: any) {
        console.warn('[Binance Pay] No se pudo consultar el estado en Binance:', err.message);
      }
    }

    const finalRes = await query(
      `SELECT status, paid_at, failure_reason FROM public.ubii_binance_orders WHERE id = $1`,
      [order.id]
    );

    return {
      orderId: order.merchant_trade_no,
      prepayId: order.prepay_id,
      profileId: order.profile_id,
      status: finalRes.rows[0]?.status || order.status,
      amount: Number(order.amount),
      baseAmountUSD: Number(order.base_amount_usd),
      igtfAmountUSD: Number(order.igtf_amount_usd),
      currency: order.currency,
      expiresAt: order.expires_at,
      paidAt: finalRes.rows[0]?.paid_at,
      failureReason: finalRes.rows[0]?.failure_reason,
      checkoutUrl: order.checkout_url,
      qrContent: order.qr_content,
    };
  },

  /**
   * Consulta el estado de una orden en la API de Binance.
   */
  async queryOrderStatus(merchantTradeNo: string): Promise<any> {
    const timestamp = Date.now().toString();
    const queryString = `merchantTradeNo=${encodeURIComponent(merchantTradeNo)}&timestamp=${timestamp}`;
    const signature = this.signRequest(timestamp, queryString);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);

    try {
      const res = await fetch(
        `https://api.binance.com/binancepay/v1/merchant/trade/order/query?${queryString}`,
        {
          method: 'GET',
          headers: {
            'X-BX-APIKEY': config.binance.apiKey,
            'X-BX-TIMESTAMP': timestamp,
            'X-BX-SIGNATURE': signature,
          },
          signal: controller.signal,
        }
      );

      const text = await res.text();
      return JSON.parse(text);
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        throw new AppError('Binance Pay no respondio a tiempo.', 504);
      }
      throw new AppError(`No se pudo consultar el estado en Binance: ${err.message}`, 502);
    } finally {
      clearTimeout(timeout);
    }
  },

  /**
   * Verifica la firma del webhook de Binance Pay.
   *
   * El proveedor no envia sesion: la proteccion es criptografica.
   *   payload = `${timestamp}\n${nonce}\n${rawBody}\n`
   *   firma   = HMAC-SHA512(payload, secretKey)
   *
   * Se aceptan hex y base64 porque Binance usa ambos segun el flujo.
   * La comparacion es en tiempo constante (timingSafeEqual) para no
   * filtrar informacion por el tiempo de respuesta.
   */
  verifyWebhookSignature(
    rawBody: string,
    timestampHeader: string | undefined,
    nonceHeader: string | undefined,
    signatureHeader: string | undefined
  ): { valid: boolean; reason?: string } {
    if (!timestampHeader || !nonceHeader || !signatureHeader) {
      return { valid: false, reason: 'Faltan cabeceras requeridas de firma Binance Pay.' };
    }

    const timestampNum = parseInt(timestampHeader, 10);
    const now = Date.now();
    const allowedWindowMs = 5 * 60 * 1000; // 5 minutos anti-replay

    if (isNaN(timestampNum) || Math.abs(now - timestampNum) > allowedWindowMs) {
      return {
        valid: false,
        reason: 'Timestamp de firma fuera de la ventana tolerada (anti-replay attack).',
      };
    }

    const secretKey = config.binance.secretKey;
    if (!secretKey || typeof secretKey !== 'string' || secretKey.trim() === '') {
      return {
        valid: false,
        reason: 'Clave secreta de Binance Pay no configurada en el servidor (fail-closed).',
      };
    }
    const payloadToSign = `${timestampHeader}\n${nonceHeader}\n${rawBody}\n`;

    const expectedHex = crypto
      .createHmac('sha512', secretKey)
      .update(payloadToSign)
      .digest('hex')
      .toUpperCase();

    const expectedBase64 = crypto
      .createHmac('sha512', secretKey)
      .update(payloadToSign)
      .digest('base64');

    const cleanSignature = signatureHeader.trim();
    const cleanSigBuf = Buffer.from(cleanSignature, 'utf-8');
    const expectedHexBuf = Buffer.from(expectedHex, 'utf-8');
    const expectedBase64Buf = Buffer.from(expectedBase64, 'utf-8');

    const matchesHex =
      cleanSigBuf.length === expectedHexBuf.length &&
      crypto.timingSafeEqual(Buffer.from(cleanSignature.toUpperCase(), 'utf-8'), expectedHexBuf);

    const matchesBase64 =
      cleanSigBuf.length === expectedBase64Buf.length &&
      crypto.timingSafeEqual(cleanSigBuf, expectedBase64Buf);

    if (matchesHex || matchesBase64) {
      return { valid: true };
    }

    return { valid: false, reason: 'Firma Binance Pay invalida.' };
  },

  /**
   * Registra la nonce de un webhook ya validado (A9).
   *
   * La ventana anti-replay de 5 minutos sobre el timestamp NO impide el
   * replay: un payload firmado se puede reenviar dentro de esa ventana y
   * el sistema lo aceptaria de nuevo. La idempotencia por
   * `merchant_trade_no` mitiga el caso comun, pero no cubre el replay de
   * un webhook de DEPOSITO contra una orden nueva, ni el replay tras un
   * rollback de la base.
   *
   * Aqui la nonce se registra en `ubii_binance_nonces`, cuya clave primaria
   * da la atomicidad: dos peticiones concurrentes con la misma nonce
   * compiten por el mismo indice y solo una inserta.
   *
   * Devuelve `true` si la nonce es nueva (el webhook debe procesarse) y
   * `false` si ya se habia visto (replay -> 401).
   *
   * Falla en cerrado: si la migracion `migration_binance_nonce.sql` no esta
   * aplicada, el webhook se rechaza con 503. Aceptar el trafico sin la
   * proteccion seria devolver el sistema al estado vulnerable.
   */
  async registerWebhookNonce(nonce: string, merchantTradeNo?: string | null): Promise<boolean> {
    try {
      const res = await query<{ register_ubii_binance_nonce: boolean }>(
        'SELECT public.register_ubii_binance_nonce($1, $2) AS register_ubii_binance_nonce',
        [nonce, merchantTradeNo || null]
      );

      // Limpieza perezosa: las nonces mas antiguas que 10 minutos ya no
      // pueden ser replayadas (la ventana de aceptacion es de 5). Se hace
      // de forma oportunista para no anadir un job programado.
      if (Math.random() < 0.05) {
        await query('SELECT public.cleanup_ubii_binance_nonces()').catch(() => undefined);
      }

      return res.rows[0]?.register_ubii_binance_nonce === true;
    } catch (err: any) {
      const code = err?.code;
      if (code === '42883' || /register_ubii_binance_nonce/i.test(err?.message || '')) {
        throw new AppError(
          'La proteccion anti-replay del webhook no esta disponible: falta aplicar la ' +
            'migracion migration_binance_nonce.sql.',
          503
        );
      }
      throw err;
    }
  },

  async releaseWebhookNonce(nonce: string): Promise<void> {
    if (!nonce || !nonce.trim()) return;
    await query('DELETE FROM public.ubii_binance_nonces WHERE nonce = $1', [nonce.trim()]);
  },

  async reconcileOrderStatus(
    merchantTradeNo: string,
    rawStatus: string,
    parsedData: Record<string, any>,
    rawPayload: unknown
  ) {
    if (!merchantTradeNo) {
      throw new AppError('merchantTradeNo o bizId es requerido en el payload.', 400);
    }

    // El estado real viene del webhook o consulta API. La RPC acepta el vocabulario
    // normalizado (PAID / EXPIRED); el payload de Binance usa otros nombres.
    let binanceStatus: string = rawStatus || 'PAID';
    if (binanceStatus === 'PAY_SUCCESS' || binanceStatus === 'SUCCESS') binanceStatus = 'PAID';
    if (binanceStatus === 'PAY_CLOSED') binanceStatus = 'EXPIRED';

    // Validacion de monto: el total notificado por Binance debe coincidir
    // con el de la orden registrada. Si no coincide, no se liquida.
    const expectedOrder = await query(
      `SELECT profile_id, amount, full_name, email, currency
         FROM public.ubii_binance_orders o
         JOIN public.ubii_profiles p ON p.id = o.profile_id
        WHERE o.merchant_trade_no = $1`,
      [merchantTradeNo]
    );

    if (expectedOrder.rowCount === 0) {
      throw new AppError(`Orden de Binance Pay no encontrada: ${merchantTradeNo}`, 404);
    }

    const expected = expectedOrder.rows[0];

    if (binanceStatus === 'PAID') {
      if (parsedData.totalFee === undefined || parsedData.totalFee === null) {
        throw new AppError('El webhook PAY_SUCCESS debe incluir totalFee.', 400);
      }
      const notified = Number(parsedData.totalFee);
      const expectedAmount = Number(expected.amount);

      if (isNaN(notified) || Math.abs(notified - expectedAmount) > 0.01) {
        throw new AppError(
          `El monto notificado por Binance (${parsedData.totalFee}) no coincide con el de la orden (${expectedAmount}). No se liquida.`,
          409
        );
      }
    }

    const rpcRes = await query(
      `SELECT public.process_binance_payment($1, $2, $3) as result`,
      [merchantTradeNo, binanceStatus, JSON.stringify(rawPayload)]
    );

    const res = rpcRes.rows[0]?.result;

    if (res?.idempotent) {
      return { processed: true, idempotent: true, tradeNo: merchantTradeNo, rpcResult: res };
    }

    // Comprobante por correo y sincronizacion best-effort con Frappe Core.
    if (res?.orderType === 'loan_repayment' && res?.repayResult) {
      try {
        const loanMetaRes = await query(
          `SELECT l.loan_number, l.frappe_loan_id
             FROM public.ubii_binance_orders o
             JOIN public.ubii_loans l ON l.id = o.loan_id
            WHERE o.merchant_trade_no = $1
            LIMIT 1`,
          [merchantTradeNo]
        );
        const loanMeta = loanMetaRes.rows[0];
        if (loanMeta?.frappe_loan_id) {
          await frappeService.syncRepayment({
            loanNumber: loanMeta.loan_number,
            frappeLoanId: loanMeta.frappe_loan_id,
            amount: Number(res.baseAmountUSD || expected.amount),
            reference: merchantTradeNo,
            paymentMethod: 'binance_pay',
          });
        }
      } catch (frappeErr: any) {
        console.warn('[Binance Pay] Frappe repayment sync warning:', frappeErr?.message);
      }
    }

    if (expected.email && res?.status === 'PAID') {
      try {
        await emailService.sendMail(
          expected.email,
          `Pago Binance Pay Conciliado: $${Number(expected.amount).toFixed(2)} USDT`,
          `<div style="font-family: sans-serif; background: #0B0E14; color: #fff; padding: 24px; border-radius: 16px;">
            <h2 style="color: #F3BA2F;">Pago Confirmado via Binance Pay</h2>
            <p>Hola <strong>${escapeHtml(expected.full_name)}</strong>,</p>
            <p>Recibimos tu pago de <strong>$${Number(expected.amount).toFixed(2)} USDT</strong>.</p>
            <p><strong>Referencia:</strong> ${escapeHtml(merchantTradeNo)}</p>
          </div>`
        );
      } catch (err: any) {
        console.warn('[Binance Pay] No se pudo enviar el comprobante:', err.message);
      }
    }

    return { processed: true, tradeNo: merchantTradeNo, rpcResult: res };
  },

  /**
   * Procesa la notificacion de pago.
   *
   * Delega en `reconcileOrderStatus` / `process_binance_payment`.
   */
  async processWebhookPayment(webhookData: BinanceWebhookPayload) {
    let parsedData: any = {};
    try {
      parsedData =
        typeof webhookData.data === 'string'
          ? JSON.parse(webhookData.data)
          : webhookData.data;
    } catch {
      parsedData = {};
    }

    const merchantTradeNo = parsedData?.merchantTradeNo || webhookData.bizId;
    return this.reconcileOrderStatus(
      merchantTradeNo || '',
      webhookData.bizStatus || 'PAID',
      parsedData || {},
      webhookData
    );
  },

  /**
   * Retiro / envio a Binance Pay (Payout).
   *
   * NO IMPLEMENTADO CONTRA LA API DE BINANCE.
   *
   * Se mantiene el control de saldo y las validaciones de formato del
   * destinatario, pero la llamada real a Binance (que requiere credenciales
   * de payout y una cuenta espejo en Binance) no esta habilitada. Mientras
   * tanto el endpoint responde 501 explicito en lugar de un exito falso.
   */
  async createPayout(request: BinancePayoutRequest) {
    const amount = Number(Number(request.amount).toFixed(2));

    if (isNaN(amount) || amount <= 0) {
      throw new AppError('El monto a retirar debe ser mayor a 0 USDT.', 400);
    }

    const cleanRecipient = request.recipientValue ? request.recipientValue.trim() : '';
    if (!cleanRecipient) {
      throw new AppError('El identificador del destinatario de Binance es obligatorio.', 400);
    }

    // Validacion de formato del identificador.
    if (request.recipientType === 'EMAIL') {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanRecipient)) {
        throw new AppError('El formato de correo de Binance Pay es invalido.', 400);
      }
    } else {
      if (!/^\d{8,12}$/.test(cleanRecipient)) {
        throw new AppError(
          `El ${request.recipientType} de Binance debe contener entre 8 y 12 digitos numericos.`,
          400
        );
      }
    }

    if (!isBinanceConfigured()) {
      throw new BinanceNotConfiguredError(
        'Los retiros a Binance Pay no estan habilitados: falta configurar las credenciales de la pasarela.'
      );
    }

    // ------------------------------------------------------------------
    // Punto de integracion: llamada real a la API de payout de Binance.
    //
    // Requiere, ademas de las credenciales, una cuenta espejo en Binance
    // con saldo disponible: el payout mueve fondos de esa cuenta al
    // destinatario. Hasta que exista esa cuenta, este bloque no debe
    // ejecutarse.
    // ------------------------------------------------------------------
    throw new AppError(
      'El retiro a Binance Pay requiere una cuenta espejo en Binance con saldo disponible. ' +
        'La integracion de payout no esta habilitada en esta instalacion. ' +
        'Use el retiro por pago movil o transferencia bancaria.',
      501
    );
  },
};
