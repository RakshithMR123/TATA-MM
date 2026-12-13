import { useMemo, useState, type FormEvent } from 'react';
import { Lock, Search } from 'lucide-react';
import {
  CATEGORY_CODE_MAP,
  GST_SLABS,
  MATERIAL_CATEGORIES,
  UOM_OPTIONS,
  type Material,
  type MaterialCategory,
  type UnitOfMeasure,
  type UserRole,
} from '../../types/erp';
import { formatDate, formatINR } from '../../lib/api';
import { createMaterial } from '../../lib/firestoreErp';

interface MaterialsViewProps {
  userId: string;
  activeRole: UserRole;
  materials: Material[];
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

export function MaterialsView({
  userId,
  activeRole,
  materials,
  onRefresh,
  onNotify,
}: MaterialsViewProps) {
  const [name, setName] = useState('');
  const [category, setCategory] = useState<MaterialCategory>('Raw Material');
  const [uom, setUom] = useState<UnitOfMeasure>('PCS');
  const [hsnCode, setHsnCode] = useState('');
  const [gstRate, setGstRate] = useState<number>(18);
  const [standardPriceInr, setStandardPriceInr] = useState('');
  const [storageLocation, setStorageLocation] = useState('WH-BLR-01');
  const [submitting, setSubmitting] = useState(false);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');

  const canRegister = activeRole === 'System Admin';

  // Preview next auto-generated MM code pattern
  const previewMmCode = useMemo(() => {
    const code = CATEGORY_CODE_MAP[category];
    const prefix = `MM-${code}-`;
    const matching = materials.filter((m) => m.mm_code.startsWith(prefix));
    let maxSeq = 0;
    for (const m of matching) {
      const seq = Number(m.mm_code.split('-')[2]);
      if (!Number.isNaN(seq) && seq > maxSeq) maxSeq = seq;
    }
    return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
  }, [category, materials]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const created = await createMaterial(userId, activeRole, materials, {
        name,
        category,
        uom,
        hsn_code: hsnCode,
        gst_rate: gstRate,
        standard_price_inr: Number(standardPriceInr),
        storage_location: storageLocation,
      });
      onNotify(
        'success',
        `Material ${created.mm_code} (${created.name}) registered in Firestore Material Master.`
      );
      setName('');
      setHsnCode('');
      setStandardPriceInr('');
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to register material.');
    } finally {
      setSubmitting(false);
    }
  };

  const filteredMaterials = useMemo(() => {
    const q = search.trim().toLowerCase();
    return materials.filter((m) => {
      if (categoryFilter !== 'ALL' && m.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        m.mm_code.toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q) ||
        m.hsn_code.includes(q) ||
        m.storage_location.toLowerCase().includes(q)
      );
    });
  }, [materials, search, categoryFilter]);

  return (
    <div className="space-y-6">
      {/* Material Master Registration Form */}
      <section className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 mb-5">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Register New Material Master (MM Code)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Auto-generates structured TATA MM codes with 8-digit HSN / SAC classification and GST tax slabs.
            </p>
          </div>
          <div className="text-right">
            <div className="text-[11px] text-slate-500">Next Auto-Generated Code</div>
            <div className="font-mono text-sm font-semibold text-[#0070F2] tabular-nums">
              {previewMmCode}
            </div>
          </div>
        </div>

        {!canRegister ? (
          <div className="flex items-center gap-3 p-4 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-600">
            <Lock className="w-4 h-4 text-slate-400 shrink-0" />
            <span>
              Material Master creation is restricted to <strong>System Admin</strong>. Sign in as System Admin to register new MM codes.
            </span>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
              <div className="md:col-span-5">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Material Description / Name
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g., Industrial Hydraulic Oil ISO VG 68"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                />
              </div>

              <div className="md:col-span-3">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Material Category
                </label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as MaterialCategory)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                >
                  {MATERIAL_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat} ({CATEGORY_CODE_MAP[cat]})
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Unit of Measure
                </label>
                <select
                  value={uom}
                  onChange={(e) => setUom(e.target.value as UnitOfMeasure)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                >
                  {UOM_OPTIONS.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  GST Tax Slab (%)
                </label>
                <select
                  value={gstRate}
                  onChange={(e) => setGstRate(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                >
                  {GST_SLABS.map((slab) => (
                    <option key={slab} value={slab}>
                      {slab}% GST
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
              <div className="md:col-span-4">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  8-Digit HSN / SAC Code
                </label>
                <input
                  type="text"
                  required
                  maxLength={8}
                  pattern="\d{8}"
                  value={hsnCode}
                  onChange={(e) => setHsnCode(e.target.value.replace(/\D/g, '').slice(0, 8))}
                  placeholder="e.g., 27101980"
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                />
              </div>

              <div className="md:col-span-3">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Standard Valuation Price (INR)
                </label>
                <input
                  type="number"
                  min="0.01"
                  step="any"
                  required
                  value={standardPriceInr}
                  onChange={(e) => setStandardPriceInr(e.target.value)}
                  placeholder="e.g., 1250"
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                />
              </div>

              <div className="md:col-span-3">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Warehouse Storage Location
                </label>
                <input
                  type="text"
                  required
                  value={storageLocation}
                  onChange={(e) => setStorageLocation(e.target.value)}
                  placeholder="e.g., WH-PUN-MRO1"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                />
              </div>

              <div className="md:col-span-2">
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full px-4 py-2 text-xs font-medium text-white bg-[#0070F2] hover:bg-[#085CAF] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
                >
                  {submitting ? 'Saving...' : 'Create MM Code'}
                </button>
              </div>
            </div>
          </form>
        )}
      </section>

      {/* Material Master Directory */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Material Master Directory ({filteredMaterials.length})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Centralized TATA MM item catalog with HSN compliance and standard valuation rates
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
            >
              <option value="ALL">All Categories</option>
              {MATERIAL_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search MM code, HSN, name..."
                className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md w-56 focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
              />
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                <th className="py-3 px-6">MM Code</th>
                <th className="py-3 px-4">Material Description</th>
                <th className="py-3 px-4">Category &amp; UOM</th>
                <th className="py-3 px-4">HSN / SAC</th>
                <th className="py-3 px-4 text-right">GST Slab</th>
                <th className="py-3 px-4 text-right">Std. Valuation (INR)</th>
                <th className="py-3 px-4">Storage Location</th>
                <th className="py-3 px-6 text-right">Registered</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filteredMaterials.map((m) => (
                <tr key={m.id} className="hover:bg-slate-50/70">
                  <td className="py-3 px-6 font-mono font-semibold text-slate-900 whitespace-nowrap">
                    {m.mm_code}
                  </td>
                  <td className="py-3 px-4 font-medium text-slate-900">
                    {m.name}
                  </td>
                  <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                    {m.category} · <span className="font-mono">{m.uom}</span>
                  </td>
                  <td className="py-3 px-4 font-mono tabular-nums text-slate-800 whitespace-nowrap">
                    {m.hsn_code}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                    {m.gst_rate}%
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                    {formatINR(m.standard_price_inr)}
                  </td>
                  <td className="py-3 px-4 font-mono text-slate-600 whitespace-nowrap">
                    {m.storage_location}
                  </td>
                  <td className="py-3 px-6 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                    {formatDate(m.created_at)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
