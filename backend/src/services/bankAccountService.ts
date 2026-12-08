import { pool } from '../config/db.js';

export interface BankAccountInput {
  profileId: string;
  bankCode: string;
  bankName: string;
  accountNumber?: string;
  accountType: 'pago_movil' | 'corriente' | 'ahorro';
  phone?: string;
  cedulaType: 'V' | 'E' | 'J';
  cedulaNumber: string;
  accountHolderName: string;
  isDefault?: boolean;
}

export const bankAccountService = {
  /**
   * Get all registered bank accounts for a user profile
   */
  async getByProfile(profileId: string) {
    const res = await pool.query(
      `SELECT id, profile_id as "profileId", bank_code as "bankCode", bank_name as "bankName",
              account_number as "accountNumber", account_type as "accountType", phone,
              cedula_type as "cedulaType", cedula_number as "cedulaNumber",
              account_holder_name as "accountHolderName", is_default as "isDefault",
              is_verified as "isVerified", created_at as "createdAt"
       FROM public.ubii_bank_accounts
       WHERE profile_id = $1
       ORDER BY is_default DESC, created_at DESC`,
      [profileId]
    );
    return res.rows;
  },

  /**
   * Register a new bank account or Pago Móvil destination
   */
  async create(input: BankAccountInput) {
    // 1. Verify user profile and KYC Cédula ownership
    const profRes = await pool.query(
      `SELECT id, full_name, cedula_type, cedula_number, kyc_status FROM public.ubii_profiles WHERE id = $1`,
      [input.profileId]
    );

    if (profRes.rowCount === 0) {
      throw new Error('Perfil de usuario no encontrado.');
    }

    const profile = profRes.rows[0];

    if (profile.kyc_status !== 'approved') {
      throw new Error('Debes completar y aprobar tu verificación KYC antes de registrar cuentas bancarias.');
    }

    // Anti-fraud: Bank account titular must match the KYC profile Cédula (SUDEBAN norm)
    const cleanProfileCedula = profile.cedula_number.replace(/\D/g, '').replace(/^0+/, '');
    const cleanInputCedula = input.cedulaNumber.replace(/\D/g, '').replace(/^0+/, '');

    if (cleanProfileCedula !== cleanInputCedula) {
      throw new Error(
        `Por regulación bancaria SUDEBAN y prevención de legitimación de capitales, la cuenta de desembolso debe pertenecer al titular del crédito (Cédula: ${profile.cedula_type}-${profile.cedula_number}).`
      );
    }

    // 2. Validate Bank Code
    const cleanBankCode = input.bankCode.trim();
    if (!/^[0-9]{4}$/.test(cleanBankCode)) {
      throw new Error('El código de banco debe contener 4 dígitos.');
    }

    // 3. Validate Account or Pago Móvil
    let cleanAccNum = input.accountNumber?.trim() || '';
    let cleanPhone = input.phone?.trim() || '';

    if (input.accountType === 'pago_movil') {
      const normalizedPhone = cleanPhone.replace(/\D/g, '');
      if (!normalizedPhone || !/^(0412|0414|0424|0416|0426)[0-9]{7}$/.test(normalizedPhone)) {
        throw new Error('El número de teléfono para Pago Móvil debe ser válido (0412, 0414, 0424, 0416, 0426).');
      }
      cleanPhone = normalizedPhone;
    } else {
      const numericAcc = cleanAccNum.replace(/\D/g, '');
      if (numericAcc.length !== 20) {
        throw new Error('El número de cuenta bancaria debe contener exactamente 20 dígitos numéricos.');
      }
      if (!numericAcc.startsWith(cleanBankCode)) {
        throw new Error(`Los primeros 4 dígitos de la cuenta (${numericAcc.slice(0, 4)}) no coinciden con el banco seleccionado (${cleanBankCode}).`);
      }
      cleanAccNum = numericAcc;
    }

    // 4. Handle default flag
    if (input.isDefault) {
      await pool.query(
        `UPDATE public.ubii_bank_accounts SET is_default = false WHERE profile_id = $1`,
        [input.profileId]
      );
    } else {
      // Check if this is the first account; if so, make it default
      const countRes = await pool.query(
        `SELECT COUNT(*) FROM public.ubii_bank_accounts WHERE profile_id = $1`,
        [input.profileId]
      );
      if (parseInt(countRes.rows[0].count, 10) === 0) {
        input.isDefault = true;
      }
    }

    // 5. Insert
    const insertRes = await pool.query(
      `INSERT INTO public.ubii_bank_accounts (
        profile_id, bank_code, bank_name, account_number, account_type, phone,
        cedula_type, cedula_number, account_holder_name, is_default, is_verified
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, true)
      RETURNING id, profile_id as "profileId", bank_code as "bankCode", bank_name as "bankName",
                account_number as "accountNumber", account_type as "accountType", phone,
                cedula_type as "cedulaType", cedula_number as "cedulaNumber",
                account_holder_name as "accountHolderName", is_default as "isDefault",
                is_verified as "isVerified", created_at as "createdAt"`,
      [
        input.profileId,
        cleanBankCode,
        input.bankName.trim(),
        cleanAccNum || null,
        input.accountType,
        cleanPhone || null,
        profile.cedula_type,
        cleanProfileCedula,
        input.accountHolderName.trim() || profile.full_name,
        input.isDefault || false,
      ]
    );

    const newAcc = insertRes.rows[0];

    // Log audit
    await pool.query(
      `INSERT INTO public.ubii_audit_logs (action, category, target_profile_id, entity_type, metadata)
       VALUES ('BANK_ACCOUNT_REGISTERED', 'financial', $1, 'BankAccount', $2)`,
      [input.profileId, JSON.stringify({ bankAccountId: newAcc.id, bankName: newAcc.bankName, type: newAcc.accountType })]
    );

    return newAcc;
  },

  /**
   * Delete or deactivate bank account
   */
  async delete(id: string, profileId: string) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // 1. Bloquear la fila de la cuenta bancaria para evitar carreras con originacion concurrente
      const accRes = await client.query(
        `SELECT id, is_default FROM public.ubii_bank_accounts WHERE id = $1 AND profile_id = $2 FOR UPDATE`,
        [id, profileId]
      );

      if (accRes.rowCount === 0) {
        await client.query('ROLLBACK');
        return false;
      }

      const wasDefault = accRes.rows[0].is_default;

      // 2. Validar que la cuenta bancaria no este vinculada a un prestamo activo o vencido en curso
      const activeLoanRes = await client.query(
        `SELECT id, loan_number, status
         FROM public.ubii_loans
         WHERE bank_account_id = $1 AND status IN ('active', 'overdue')
         LIMIT 1
         FOR UPDATE`,
        [id]
      );

      if (activeLoanRes.rowCount && activeLoanRes.rowCount > 0) {
        throw new Error(
          `No puedes eliminar esta cuenta bancaria porque está vinculada al crédito activo ${activeLoanRes.rows[0].loan_number}.`
        );
      }

      const res = await client.query(
        `DELETE FROM public.ubii_bank_accounts WHERE id = $1 AND profile_id = $2 RETURNING id`,
        [id, profileId]
      );

      const deleted = res.rowCount !== null && res.rowCount > 0;

      // 3. Si era la predeterminada, reasignar atomicamente a la cuenta restante más reciente
      if (deleted && wasDefault) {
        await client.query(
          `UPDATE public.ubii_bank_accounts
           SET is_default = true
           WHERE id = (
             SELECT id FROM public.ubii_bank_accounts
             WHERE profile_id = $1
             ORDER BY created_at DESC
             LIMIT 1
           )`,
          [profileId]
        );
      }

      await client.query('COMMIT');
      return deleted;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  },
};
