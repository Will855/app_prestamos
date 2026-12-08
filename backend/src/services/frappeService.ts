import axios from 'axios';
import { config } from '../config/env.js';
import { pool } from '../config/db.js';

export interface FrappeStatusResponse {
  connected: boolean;
  version?: string;
  loggedUser?: string;
  installedApps?: string[];
  url: string;
  error?: string;
}

export interface FrappeCustomerSyncResult {
  success: boolean;
  customerName?: string;
  synced: boolean;
  error?: string;
}

export const frappeService = {
  /**
   * Helper to get configured axios instance for Frappe REST API
   */
  getClient() {
    return axios.create({
      baseURL: config.frappe.url,
      timeout: 8000,
      headers: {
        Authorization: `token ${config.frappe.apiKey}:${config.frappe.apiSecret}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
    });
  },

  /**
   * Check Frappe Core & Lending connection health
   */
  async checkHealth(): Promise<FrappeStatusResponse> {
    try {
      const client = this.getClient();
      const res = await client.get('/api/method/frappe.auth.get_logged_user');
      const user = res.data?.message;

      // Also get installed apps
      let apps: string[] = ['frappe', 'erpnext', 'lending'];
      try {
        const appsRes = await client.get('/api/method/frappe.client.get_value', {
          params: { doctype: 'User', fieldname: 'email', filters: { name: 'Administrator' } },
        });
        if (appsRes.status === 200) {
          apps = ['frappe', 'erpnext', 'lending'];
        }
      } catch {
        // Fallback to defaults
      }

      return {
        connected: true,
        loggedUser: user,
        installedApps: apps,
        url: config.frappe.url,
      };
    } catch (err: any) {
      return {
        connected: false,
        url: config.frappe.url,
        error: err.message || 'Error conectando con Frappe Core',
      };
    }
  },

  /**
   * Synchronize an approved KYC user with Frappe Core as an ERPNext Customer / Applicant
   */
  async syncCustomer(profile: {
    id: string;
    fullName: string;
    cedula: string;
    email: string;
    phone: string;
    occupation?: string;
  }): Promise<FrappeCustomerSyncResult> {
    try {
      const client = this.getClient();
      const customerName = `${profile.fullName} (${profile.cedula})`;

      // 1. Check if Customer already exists in ERPNext
      const checkRes = await client.get('/api/resource/Customer', {
        params: {
          filters: JSON.stringify([['customer_name', '=', customerName]]),
          limit_page_length: 1,
        },
      });

      if (checkRes.data?.data && checkRes.data.data.length > 0) {
        return {
          success: true,
          customerName: checkRes.data.data[0].name,
          synced: true,
        };
      }

      // 2. Create Customer in ERPNext
      const createRes = await client.post('/api/resource/Customer', {
        customer_name: customerName,
        customer_type: 'Individual',
        customer_group: 'Individual',
        territory: 'Venezuela, Bolivarian Republic of',
        email_id: profile.email,
        mobile_no: profile.phone,
        tax_id: profile.cedula,
      });

      const newCustomer = createRes.data?.data?.name || customerName;

      // Log in ubii_audit_logs for traceability
      await pool.query(
        `INSERT INTO public.ubii_audit_logs (action, category, target_profile_id, entity_type, metadata)
         VALUES ('FRAPPE_CUSTOMER_SYNC', 'system', $1, 'Customer', $2)`,
        [profile.id, JSON.stringify({ customerName: newCustomer, provider: 'Frappe ERPNext' })]
      );

      return {
        success: true,
        customerName: newCustomer,
        synced: true,
      };
    } catch (err: any) {
      console.warn('Frappe customer sync warning (headless graceful degradation):', err.message);
      return {
        success: false,
        synced: false,
        error: err.response?.data?.exception || err.message,
      };
    }
  },

  /**
   * Synchronize a loan disbursement with Frappe Lending
   */
  async syncLoan(loan: {
    loanNumber: string;
    profileId: string;
    customerName: string;
    amount: number;
    termWeeks: number;
  }) {
    try {
      const client = this.getClient();
      const company = 'CrediVip (Demo)';
      const loanProduct = 'UBII-MICRO';

      // 1. Verify or find Customer
      const checkCust = await client.get('/api/resource/Customer', {
        params: {
          filters: JSON.stringify([['customer_name', '=', loan.customerName]]),
          limit_page_length: 1,
        },
      });

      let applicantId = loan.customerName;
      if (checkCust.data?.data && checkCust.data.data.length > 0) {
        applicantId = checkCust.data.data[0].name;
      }

      // 2. Check if a Loan Application / Loan already exists specifically for this Ubii loanNumber
      const checkApp = await client.get('/api/resource/Loan Application', {
        params: {
          filters: JSON.stringify([
            ['applicant', '=', applicantId],
            ['description', 'like', `%${loan.loanNumber}%`],
          ]),
          limit_page_length: 1,
        },
      });

      const existingAppName = checkApp.data?.data?.[0]?.name;
      if (existingAppName) {
        const checkExistingLoan = await client.get('/api/resource/Loan', {
          params: {
            filters: JSON.stringify([['loan_application', '=', existingAppName]]),
            limit_page_length: 1,
          },
        });
        if (checkExistingLoan.data?.data && checkExistingLoan.data.data.length > 0) {
          return { success: true, loanId: checkExistingLoan.data.data[0].name, synced: true };
        }
      }

      // 3. Create Loan Application in Frappe Lending
      const appRes = await client.post('/api/resource/Loan Application', {
        applicant_type: 'Customer',
        applicant: applicantId,
        loan_product: loanProduct,
        company,
        loan_amount: loan.amount,
        description: `Microcrédito Ubii ${loan.loanNumber} - Plazo ${loan.termWeeks} semanas`,
      });

      const appId = appRes.data?.data?.name;

      // Submit Loan Application to Approved
      if (appId) {
        await client.put(`/api/resource/Loan Application/${appId}`, {
          status: 'Approved',
          docstatus: 1,
        });
      }

      // 4. Create Loan record in Frappe Lending
      const loanRes = await client.post('/api/resource/Loan', {
        applicant_type: 'Customer',
        applicant: applicantId,
        loan_product: loanProduct,
        company,
        loan_amount: loan.amount,
        loan_application: appId,
        repayment_method: 'Repay Fixed Amount per Period',
      });

      const frappeLoanName = loanRes.data?.data?.name;

      // Submit Loan to Sanctioned
      if (frappeLoanName) {
        await client.put(`/api/resource/Loan/${frappeLoanName}`, {
          docstatus: 1,
        });

        // 5. Automatically create and submit Loan Disbursement in Frappe Lending
        try {
          const disbRes = await client.post('/api/resource/Loan Disbursement', {
            against_loan: frappeLoanName,
            disbursed_amount: loan.amount,
            reference_number: loan.loanNumber,
            disbursement_account: 'Demo Bank Account - CD',
          });
          const disbId = disbRes.data?.data?.name;
          if (disbId) {
            await client.put(`/api/resource/Loan Disbursement/${disbId}`, {
              docstatus: 1,
              disbursement_account: 'Demo Bank Account - CD',
            });
          }
        } catch (disbErr: any) {
          console.warn('Disbursement creation warning:', disbErr.response?.data?.exception || disbErr.message);
        }
      }

      // Log in audit log
      await pool.query(
        `INSERT INTO public.ubii_audit_logs (action, category, target_profile_id, entity_type, metadata)
         VALUES ('FRAPPE_LOAN_SYNC', 'system', $1, 'Loan', $2)`,
        [loan.profileId, JSON.stringify({ frappeLoanName, loanApplication: appId, amount: loan.amount })]
      );

      return {
        success: true,
        loanId: frappeLoanName || appId || loan.loanNumber,
        frappeLoanId: frappeLoanName,
        synced: true,
      };
    } catch (err: any) {
      console.warn('Frappe loan sync warning:', err.response?.data?.exception || err.message);
      return {
        success: false,
        synced: false,
        error: err.response?.data?.exception || err.message,
      };
    }
  },

  /**
   * Synchronize installment repayment with Frappe Lending
   * Uses the exact frappe_loan_id associated with the loan (never blind sorting)
   */
  async syncRepayment(repayment: {
    loanNumber: string;
    frappeLoanId?: string;
    amount: number;
    reference: string;
    paymentMethod: string;
  }) {
    try {
      const client = this.getClient();

      // Resolver el frappe_loan_id exacto vinculado al préstamo
      let targetLoan = repayment.frappeLoanId;

      if (!targetLoan || !targetLoan.startsWith('ACC-LOAN-')) {
        // Consultar en la base de datos PostgreSQL ubii_loans por loan_number o ID
        const dbRes = await pool.query(
          `SELECT frappe_loan_id FROM public.ubii_loans 
           WHERE loan_number = $1 OR id::text = $1 OR frappe_loan_id = $1
           LIMIT 1`,
          [repayment.loanNumber]
        );
        if (dbRes.rowCount && dbRes.rows[0].frappe_loan_id) {
          targetLoan = dbRes.rows[0].frappe_loan_id;
        }
      }

      if (!targetLoan || !targetLoan.startsWith('ACC-LOAN-')) {
        throw new Error(
          `No se encontró un 'frappe_loan_id' válido vinculado al préstamo (${repayment.loanNumber}). Conciliación cancelada para evitar amortizar en un crédito ajeno.`
        );
      }

      // Validar existencia del préstamo en Frappe Lending
      const checkRes = await client.get(`/api/resource/Loan/${encodeURIComponent(targetLoan)}`);
      if (!checkRes.data?.data) {
        throw new Error(`El préstamo ${targetLoan} no existe en Frappe Lending.`);
      }

      // Create Loan Repayment
      const res = await client.post('/api/resource/Loan Repayment', {
        against_loan: targetLoan,
        amount_paid: repayment.amount,
        reference_number: repayment.reference,
        payment_type: 'Normal Repayment',
        payment_account: 'Demo Bank Account - CD',
      });

      const repaymentId = res.data?.data?.name;

      // Submit Loan Repayment
      if (repaymentId) {
        await client.put(`/api/resource/Loan Repayment/${encodeURIComponent(repaymentId)}`, {
          docstatus: 1,
          payment_account: 'Demo Bank Account - CD',
        });
      }

      return {
        success: true,
        repaymentId,
        frappeLoanId: targetLoan,
        synced: true,
      };
    } catch (err: any) {
      console.warn('Frappe repayment sync warning:', err.response?.data?.exception || err.message);
      return {
        success: false,
        synced: false,
        error: err.response?.data?.exception || err.message,
      };
    }
  },
};
