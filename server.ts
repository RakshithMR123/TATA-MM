import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { deliverExecutiveEmail, getSmtpStatus } from './server/email.ts';
import { requireFirebaseAuth } from './server/firebaseAuth.ts';
import {
  getSapStatus,
  isValidSapDiagnosticProbe,
  pullMaterialsFromSap,
  pushGrnToSap,
  pushPurchaseOrderToSap,
  pushPurchaseRequisitionToSap,
  runSapDiagnostic,
  testSapConnection,
} from './server/sap.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '512kb' }));

  const allowedOrigins = new Set<string>([
    'https://rakshithmr123.github.io',
    ...(process.env.ALLOWED_ORIGIN
      ? process.env.ALLOWED_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean)
      : []),
  ]);

  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && allowedOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Firebase-Auth, Authorization, X-Active-Role');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/smtp/status', (_req, res) => {
    res.json(getSmtpStatus());
  });

  app.post('/api/smtp/deliver', async (req, res) => {
    const to = String(req.body?.to ?? '').trim();
    const cc = req.body?.cc ? String(req.body.cc).trim() : null;
    const subject = String(req.body?.subject ?? '').trim();
    const documentId = String(req.body?.documentId ?? '').trim();
    const bodyText = String(req.body?.bodyText ?? '').trim();

    if (!EMAIL_REGEX.test(to)) {
      res.status(400).json({ error: 'Valid recipient email is required.' });
      return;
    }
    if (cc && !EMAIL_REGEX.test(cc)) {
      res.status(400).json({ error: 'Valid CC email is required.' });
      return;
    }
    if (subject.length < 3 || subject.length > 240 || bodyText.length < 5 || bodyText.length > 4000) {
      res.status(400).json({ error: 'Invalid email subject or body length.' });
      return;
    }

    let actionLinks = null;
    if (req.body?.actionLinks && typeof req.body.actionLinks === 'object') {
      const rawLinks = req.body.actionLinks as Record<string, unknown>;
      const acceptUrl = String(rawLinks.acceptUrl ?? '').trim();
      const rejectUrl = String(rawLinks.rejectUrl ?? '').trim();
      const acceptLabel = String(rawLinks.acceptLabel ?? 'Accept').trim();
      const rejectLabel = String(rawLinks.rejectLabel ?? 'Reject').trim();
      if (
        /^https?:\/\//i.test(acceptUrl) &&
        /^https?:\/\//i.test(rejectUrl) &&
        acceptUrl.length <= 500 &&
        rejectUrl.length <= 500
      ) {
        actionLinks = {
          acceptUrl,
          rejectUrl,
          acceptLabel: acceptLabel.slice(0, 60) || 'Accept',
          rejectLabel: rejectLabel.slice(0, 60) || 'Reject',
        };
      }
    }

    const result = await deliverExecutiveEmail({
      to,
      cc,
      subject,
      documentId: documentId.slice(0, 60) || 'TATA-MM',
      bodyText,
      actionLinks,
    });

    res.json(result);
  });

  // SAP S/4HANA / ECC OData Integration Routes (Firebase Auth protected)
  app.get('/api/sap/status', requireFirebaseAuth, (_req, res) => {
    res.json(getSapStatus());
  });

  app.post('/api/sap/test', requireFirebaseAuth, async (_req, res) => {
    try {
      const result = await testSapConnection();
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'SAP connection test failed.';
      const status = message.includes('not configured') ? 400 : 422;
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/sap/sync-pr', requireFirebaseAuth, async (req, res) => {
    const body = req.body ?? {};
    const prNumber = String(body.pr_number ?? '').trim();
    const mmCode = String(body.mm_code ?? '').trim();
    const plantCode = String(body.plant_code ?? '').trim();
    const storageLocation = String(body.storage_location ?? '').trim();
    const deliveryDate = String(body.delivery_date ?? '').trim();
    const quantity = Number(body.quantity);
    const unitPrice = Number(body.unit_price);

    if (!prNumber || !mmCode || !plantCode || !storageLocation) {
      res.status(400).json({ error: 'PR number, material code, plant code, and storage location are required.' });
      return;
    }
    if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(unitPrice) || unitPrice <= 0) {
      res.status(400).json({ error: 'Valid quantity and unit price are required.' });
      return;
    }

    try {
      const result = await pushPurchaseRequisitionToSap({
        pr_number: prNumber,
        department: String(body.department ?? '').trim(),
        mm_code: mmCode,
        material_name: String(body.material_name ?? mmCode).trim(),
        material_uom: String(body.material_uom ?? 'PCS').trim(),
        plant_code: plantCode,
        storage_location: storageLocation,
        delivery_date: deliveryDate,
        quantity,
        currency: String(body.currency ?? 'INR').trim(),
        unit_price: unitPrice,
        justification: String(body.justification ?? '').trim(),
      });
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to push PR to SAP.';
      const status = message.includes('not configured') ? 400 : 422;
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/sap/sync-po', requireFirebaseAuth, async (req, res) => {
    const body = req.body ?? {};
    const poNumber = String(body.po_number ?? '').trim();
    const vendorCode = String(body.vendor_code ?? '').trim();
    const mmCode = String(body.mm_code ?? '').trim();
    const quantity = Number(body.quantity);
    const unitPrice = Number(body.unit_price);

    if (!poNumber || !vendorCode || !mmCode) {
      res.status(400).json({ error: 'PO number, vendor code, and material code are required.' });
      return;
    }
    if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(unitPrice) || unitPrice <= 0) {
      res.status(400).json({ error: 'Valid quantity and unit price are required.' });
      return;
    }

    try {
      const result = await pushPurchaseOrderToSap({
        po_number: poNumber,
        pr_number: String(body.pr_number ?? '').trim(),
        sap_pr_number: body.sap_pr_number ? String(body.sap_pr_number).trim() : null,
        vendor_code: vendorCode,
        mm_code: mmCode,
        material_name: String(body.material_name ?? mmCode).trim(),
        material_uom: String(body.material_uom ?? 'PCS').trim(),
        plant_code: String(body.plant_code ?? 'PLT1').trim(),
        storage_location: String(body.storage_location ?? '0001').trim(),
        quantity,
        currency: String(body.currency ?? 'INR').trim(),
        unit_price: unitPrice,
        expected_delivery_date: String(body.expected_delivery_date ?? '').trim(),
      });
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to push PO to SAP.';
      const status = message.includes('not configured') ? 400 : 422;
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/sap/sync-grn', requireFirebaseAuth, async (req, res) => {
    const body = req.body ?? {};
    const poNumber = String(body.po_number ?? '').trim();
    const sapPoNumber = String(body.sap_po_number ?? '').trim();
    const grnNumber = String(body.grn_number ?? '').trim();
    const mmCode = String(body.mm_code ?? '').trim();
    const receivedQuantity = Number(body.received_quantity);

    if (!poNumber || !sapPoNumber || !grnNumber || !mmCode) {
      res.status(400).json({
        error: 'PO number, SAP PO number, GRN number, and material code are required. Sync the PO to SAP first.',
      });
      return;
    }
    if (!Number.isFinite(receivedQuantity) || receivedQuantity <= 0) {
      res.status(400).json({ error: 'Valid received quantity is required.' });
      return;
    }

    try {
      const result = await pushGrnToSap({
        po_number: poNumber,
        sap_po_number: sapPoNumber,
        grn_number: grnNumber,
        mm_code: mmCode,
        material_uom: String(body.material_uom ?? 'PCS').trim(),
        plant_code: String(body.plant_code ?? 'PLT1').trim(),
        storage_location: String(body.storage_location ?? '0001').trim(),
        received_quantity: receivedQuantity,
        vendor_invoice_number: String(body.vendor_invoice_number ?? '').trim(),
      });
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to post GRN to SAP.';
      const status = message.includes('not configured') ? 400 : 422;
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/sap/pull-materials', requireFirebaseAuth, async (req, res) => {
    const limit = Number(req.body?.limit ?? 20);
    try {
      const result = await pullMaterialsFromSap(Number.isFinite(limit) ? limit : 20);
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to pull materials from SAP.';
      const status = message.includes('not configured') ? 400 : 422;
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/sap/diagnose', requireFirebaseAuth, async (req, res) => {
    const probeId = String(req.body?.probeId ?? '').trim();
    if (!isValidSapDiagnosticProbe(probeId)) {
      res.status(400).json({ error: 'Invalid SAP diagnostic probe selected.' });
      return;
    }

    const rawSample =
      req.body?.samplePr && typeof req.body.samplePr === 'object'
        ? (req.body.samplePr as Record<string, unknown>)
        : undefined;

    try {
      const result = await runSapDiagnostic(
        probeId,
        rawSample
          ? {
              pr_number: String(rawSample.pr_number ?? ''),
              department: String(rawSample.department ?? ''),
              mm_code: String(rawSample.mm_code ?? ''),
              material_name: String(rawSample.material_name ?? ''),
              material_uom: String(rawSample.material_uom ?? 'PCS'),
              plant_code: String(rawSample.plant_code ?? ''),
              storage_location: String(rawSample.storage_location ?? ''),
              delivery_date: String(rawSample.delivery_date ?? ''),
              quantity: Number(rawSample.quantity ?? 1),
              currency: String(rawSample.currency ?? 'INR'),
              unit_price: Number(rawSample.unit_price ?? 100),
              justification: String(rawSample.justification ?? ''),
            }
          : undefined
      );
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'SAP diagnostic test failed.';
      const status = message.includes('not configured') ? 400 : 422;
      res.status(status).json({ error: message });
    }
  });

  const distDir = path.resolve(__dirname, 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.join(distDir, 'index.html'));
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`TATA MM ERP server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start TATA MM server:', err);
  process.exit(1);
});
