import React, { useRef, useState } from 'react';
import { X, UserCheck, Sparkles, Building2, Briefcase, DollarSign, Calendar, Phone, Layers, Globe, ChevronDown, FileSignature, StickyNote, Plus } from 'lucide-react';
import { ClientRecord, ClientSector, RenewalPaymentChannel, ServiceType, UserRecord } from '../types/database';
import { getClientServices, getClientCustomServices } from '../lib/clientServices';
import { COMPREHENSIVE_SERVICES, CLIENT_SERVICE_OPTIONS, ClientServiceOption, splitClientServices } from '../lib/clientServices';
import { CONTRACT_ALLOWED_MIME_TYPES, CONTRACT_MAX_FILE_SIZE_BYTES, formatContractFileSize } from '../lib/clientContracts';
import { ClientCompanyId, CLIENT_COMPANY_OPTIONS } from '../lib/clientCompany';
import { PAYMENT_CHANNEL_LABELS, PAYMENT_CHANNEL_OPTIONS } from '../lib/paymentChannels';

interface ClientRegistrationModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: UserRecord;
  amTeamLeaders?: UserRecord[];
  amAgents?: UserRecord[];
  // Client Renewals page's "Add a new client with the same data" quick action (2026-11-18).
  // Pre-fills the identity/classification/services fields from an existing client — NOT its
  // contract value, dates, or renewal date, which belong to a distinct engagement and must be
  // entered fresh for the new row. Render this modal with key={prefillFrom?.id || 'new'} from the
  // caller so each open starts from the right initial state (this component's fields are plain
  // local useState, uncontrolled by the parent after mount).
  prefillFrom?: ClientRecord | null;
  // AM Renewal page's "New Client" event (2026-11-19): when true, onSubmit's 3rd argument is
  // passed as true so App.tsx's handleRegisterClient marks the new row
  // am_renewal_registered_by — the explicit, unambiguous signal the AM Renewal page filters on
  // (see 20270115000000_am_renewal_scope.sql). Never inferred from role alone, since the same
  // am_agent role also uses this exact modal from the ordinary Client Onboarding flow.
  isAmRenewalEvent?: boolean;
  onSubmit: (
    clientData: {
      name: string;
      client_contact_name?: string;
      sector: ClientSector;
      industry: string;
      company: ClientCompanyId;
      services: ServiceType[];
      other_services: string[];
      phone_number?: string;
      website_or_social_link?: string;
      contract_value: number;
      due_value?: number;
      remaining_value?: number;
      start_date: string;
      contract_duration_months?: number;
      renewal_date: string;
      am_team_lead_id?: string;
      am_agent_id?: string;
      sales_brief?: string;
      // Owner's 2026-12-05 request: "جهة الدفع" (Paid To) for a New Client registration, same as
      // a renewal payment already has — only meaningful (and only ever asked for) when this
      // modal is opened from the AM Renewal page's own "New Client" event (isAmRenewalEvent).
      // See 20270240000000_upsell_new_client_payment_channel.sql.
      payment_channel?: RenewalPaymentChannel;
    },
    contractFile: File | null,
    isAmRenewalEvent?: boolean
  ) => Promise<void>;
}

const addOneYear = (dateStr: string): string => {
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  d.setFullYear(d.getFullYear() + 1);
  return d.toISOString().split('T')[0];
};

const addMonths = (dateStr: string, months: number): string => {
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  d.setMonth(d.getMonth() + months);
  return d.toISOString().split('T')[0];
};

const SECTOR_OPTIONS: ClientSector[] = ['E-Commerce', 'Service'];
const INDUSTRY_OPTIONS = ['عطور/بخور', 'عبايات', 'أحذية وشنط', 'أخرى'];

export const ClientRegistrationModal: React.FC<ClientRegistrationModalProps> = ({
  isOpen,
  onClose,
  currentUser,
  amTeamLeaders = [],
  amAgents = [],
  prefillFrom = null,
  isAmRenewalEvent = false,
  onSubmit,
}) => {
  // Management assignments start empty; Sales and AM Agent retain their lead picker default.
  const isAmForm = currentUser.role === 'am_team_lead' || currentUser.role === 'am_agent';
  const isLeadershipForm = currentUser.role === 'executive' || currentUser.role === 'head_of_technical';
  const isManagementForm = isLeadershipForm || currentUser.role === 'am_team_lead';

  // "نفس البيانات" (same data) copies identity/classification/services/AM — NOT contract_value,
  // due/remaining, start_date, contract_duration_months, or renewal_date, which are specific to a
  // distinct engagement and must be entered fresh for this new client row.
  const [name, setName] = useState(prefillFrom ? `${prefillFrom.name} (نسخة)` : '');
  const [contactName, setContactName] = useState(prefillFrom?.client_contact_name || '');
  const [sector, setSector] = useState<ClientSector | ''>(prefillFrom?.sector || '');
  const [company, setCompany] = useState<ClientCompanyId | ''>((prefillFrom?.company as ClientCompanyId | null) || '');
  const [industry, setIndustry] = useState(prefillFrom?.industry || '');
  const [isIndustryOpen, setIsIndustryOpen] = useState(false);
  const [activeIndustryIndex, setActiveIndustryIndex] = useState(-1);
  const [phoneNumber, setPhoneNumber] = useState(prefillFrom?.phone_number || '');
  const [websiteOrSocialLink, setWebsiteOrSocialLink] = useState(prefillFrom?.website_or_social_link || '');
  const [selectedServices, setSelectedServices] = useState<ServiceType[]>(
    prefillFrom ? getClientServices(prefillFrom) : []
  );
  const [customServices, setCustomServices] = useState<string[]>(
    prefillFrom ? getClientCustomServices(prefillFrom) : []
  );
  const [customServiceInput, setCustomServiceInput] = useState('');
  const [contractValue, setContractValue] = useState<number | ''>('');
  const [dueValue, setDueValue] = useState<number | ''>('');
  const [remainingValue, setRemainingValue] = useState<number | ''>('');
  const [startDate, setStartDate] = useState(new Date().toISOString().split('T')[0]);
  const [contractDurationMonths, setContractDurationMonths] = useState<number | ''>('');
  const [renewalDate, setRenewalDate] = useState(addOneYear(new Date().toISOString().split('T')[0]));
  const [renewalDateTouched, setRenewalDateTouched] = useState(false);
  const [amAgentId, setAmAgentId] = useState(prefillFrom?.am_agent_id || '');
  const [salesBrief, setSalesBrief] = useState(prefillFrom?.sales_brief || '');
  // Owner's 2026-12-05 request: only asked for a New Client event (isAmRenewalEvent) — the
  // ordinary Client Onboarding flow has never collected a payment at registration, so this field
  // only exists/renders here, never for that flow.
  const [paymentChannel, setPaymentChannel] = useState<RenewalPaymentChannel | ''>('');
  const [contractFile, setContractFile] = useState<File | null>(null);
  const [contractFileError, setContractFileError] = useState('');
  const contractFileInputRef = useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    if (isManagementForm) {
      setAmAgentId('');
    }
  }, [isOpen, currentUser.id, isManagementForm]);
  // No role ever picks an AM Team Lead manually anymore — this auto-resolves to the one real,
  // currently-active am_team_lead if there's exactly one. Zero or more than one active lead falls
  // back to genuinely unassigned (null) rather than guessing, so this keeps working correctly
  // once a second AM Team Lead exists — at that point
  // AMQueue's unfiltered "Client Onboarding & Reception" queue is the existing safety net that
  // lets any am_team_lead claim it. Never a hardcoded placeholder id.
  const soleActiveAmTeamLeadId = amTeamLeaders.length === 1 ? amTeamLeaders[0].id : undefined;
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setErrorMsg('Please enter the client / company name.');
      return;
    }
    if (!sector) {
      setErrorMsg('Please select a sector.');
      return;
    }
    if (!company) {
      setErrorMsg('Please select which company this client belongs to.');
      return;
    }
    if (!industry.trim()) {
      setErrorMsg('Please select or enter an industry.');
      return;
    }
    if (selectedServices.length === 0 && customServices.length === 0) {
      setErrorMsg('Please select at least one service.');
      return;
    }
    // Required even when the client has no store yet — any link that identifies them (a social
    // media profile, a Drive folder, anything) so the account isn't created as a dead end with no
    // way to verify who they are. Editable later from the client dashboard like everything else
    // here, never locked in at registration.
    if (!websiteOrSocialLink.trim()) {
      setErrorMsg('Please add a link for this client (website, social media profile, Drive folder — anything that identifies them).');
      return;
    }
    if (isAmRenewalEvent && !paymentChannel) {
      setErrorMsg('Please select the payment channel ("Paid To") for this New Client registration.');
      return;
    }

    setIsSubmitting(true);
    setErrorMsg('');
    try {
      const { services, other_services } = splitClientServices([...selectedServices, ...customServices]);
      await onSubmit(
        {
          name: name.trim(),
          client_contact_name: contactName.trim() || undefined,
          sector,
          company,
          industry: industry.trim(),
          services,
          other_services,
          phone_number: phoneNumber.trim() || undefined,
          website_or_social_link: websiteOrSocialLink.trim() || undefined,
          contract_value: contractValue ? Number(contractValue) : 0,
          due_value: dueValue === '' ? undefined : Number(dueValue),
          remaining_value: remainingValue === '' ? undefined : Number(remainingValue),
          start_date: startDate,
          contract_duration_months: contractDurationMonths === '' ? undefined : Number(contractDurationMonths),
          renewal_date: renewalDate,
          am_team_lead_id: soleActiveAmTeamLeadId,
          ...(isManagementForm ? { am_agent_id: amAgentId || undefined } : {}),
          sales_brief: salesBrief.trim() || undefined,
          ...(isAmRenewalEvent && paymentChannel ? { payment_channel: paymentChannel } : {}),
        },
        contractFile,
        isAmRenewalEvent
      );
      // reset
      setName('');
      setContactName('');
      setSector('');
      setIndustry('');
      setIsIndustryOpen(false);
      setActiveIndustryIndex(-1);
      setPhoneNumber('');
      setWebsiteOrSocialLink('');
      setSelectedServices([]);
      setCustomServices([]);
      setCustomServiceInput('');
      setContractValue('');
      setDueValue('');
      setRemainingValue('');
      setContractDurationMonths('');
      if (isManagementForm) {
        setAmAgentId('');
      }
      setSalesBrief('');
      setContractFile(null);
      setContractFileError('');
      setRenewalDateTouched(false);
      setPaymentChannel('');
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error registering client');
    } finally {
      setIsSubmitting(false);
    }
  };

  const toggleService = (service: ClientServiceOption) => {
    if (service === 'comprehensive') {
      // Orthogonal to interface/creation/branding (the "Other Services" section below) — only
      // ever adds/removes the 4 COMPREHENSIVE_SERVICES, never touching whatever other-service
      // selections already exist, so a client can be شاملة + Branding at the same time.
      setSelectedServices((prev) => {
        const allCoreSelected = COMPREHENSIVE_SERVICES.every((s) => prev.includes(s));
        return allCoreSelected
          ? prev.filter((s) => !COMPREHENSIVE_SERVICES.includes(s))
          : Array.from(new Set([...prev, ...COMPREHENSIVE_SERVICES]));
      });
      return;
    }
    setSelectedServices((prev) =>
      prev.includes(service) ? prev.filter((s) => s !== service) : [...prev, service]
    );
  };

  const addCustomService = () => {
    const trimmed = customServiceInput.trim();
    if (!trimmed) return;
    setCustomServices((prev) =>
      prev.some((s) => s.toLowerCase() === trimmed.toLowerCase()) ? prev : [...prev, trimmed]
    );
    setCustomServiceInput('');
  };

  const removeCustomService = (value: string) => {
    setCustomServices((prev) => prev.filter((s) => s !== value));
  };

  // Client-side validation only, mirroring ClientContractsPanel.tsx's own check exactly (same
  // shared constants) — Storage enforces both server-side regardless. The actual upload happens
  // after the client row is created (App.tsx's handleRegisterClient calls the same
  // handleUploadClientContract this whole app already uses post-registration), since the storage
  // path needs a real client id.
  const handleContractFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setContractFileError('');

    if (!CONTRACT_ALLOWED_MIME_TYPES.includes(file.type)) {
      setContractFileError(`File type not allowed (${file.type || 'unknown'}). Allowed: PDF, Word documents, or scanned images.`);
      return;
    }
    if (file.size > CONTRACT_MAX_FILE_SIZE_BYTES) {
      setContractFileError(`File too large (${formatContractFileSize(file.size)}) — the limit is 20MB.`);
      return;
    }
    setContractFile(file);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm" dir="ltr">
      <div
        className="w-full max-w-xl max-h-[90vh] rounded-[20px] p-6 shadow-2xl relative overflow-x-hidden overflow-y-auto font-sans"
        style={{
          background: 'var(--gradient-card)',
          border: '1px solid var(--border-medium)',
        }}
      >
        {/* Top glow */}
        <div
          className="absolute -top-20 -right-20 w-48 h-48 rounded-full pointer-events-none opacity-40 blur-2xl"
          style={{ background: 'radial-gradient(circle, var(--purple) 0%, transparent 70%)' }}
        />

        <div className="flex items-center justify-between pb-4 mb-5 border-b" style={{ borderColor: 'var(--border-soft)' }}>
          <div className="flex items-center gap-3">
            <div
              className="w-10 h-10 rounded-[12px] flex items-center justify-center text-white"
              style={{ background: 'var(--gradient-badge)', border: '1px solid var(--border-strong)' }}
            >
              <UserCheck className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-lg font-bold" style={{ color: 'var(--white)' }}>
                Register New Client
              </h3>
              <p className="text-xs" style={{ color: 'var(--grey)' }}>
                {isManagementForm
                  ? 'Client will be registered for onboarding. AM assignments can be made now or later.'
                  : isAmForm
                    ? 'Client will be created as an already-active account under your management.'
                    : 'Client will be created and routed to Account Management to begin onboarding'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-stone-400 hover:text-white transition-colors"
            style={{ background: 'rgba(255, 255, 255, 0.05)' }}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {errorMsg && (
          <div
            className="p-3 mb-4 rounded-lg text-xs"
            style={{ background: 'rgba(245, 163, 163, 0.15)', border: '1px solid var(--roas-bad)', color: 'var(--roas-bad)' }}
          >
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--lilac)' }}>
              Company / Client Name <span className="text-red-400">*</span>
            </label>
            <div className="relative">
              <Building2 className="w-4 h-4 absolute left-3 top-3 text-stone-400 pointer-events-none" />
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Apex Global Trading"
                className="w-full pl-9 pr-3 py-2.5 rounded-xl text-sm transition-all focus:outline-none focus:ring-1 focus:ring-purple-400"
                style={{
                  background: 'rgba(10, 10, 13, 0.8)',
                  border: '1px solid var(--border-soft)',
                  color: 'var(--white)',
                }}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--lilac)' }}>
                Contact Person (optional)
              </label>
              <div className="relative">
                <UserCheck className="w-4 h-4 absolute left-3 top-3 text-stone-400 pointer-events-none" />
                <input
                  type="text"
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="e.g. Khaled"
                  className="w-full pl-9 pr-3 py-2.5 rounded-xl text-sm transition-all focus:outline-none focus:ring-1 focus:ring-purple-400"
                  style={{
                    background: 'rgba(10, 10, 13, 0.8)',
                    border: '1px solid var(--border-soft)',
                    color: 'var(--white)',
                  }}
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--lilac)' }}>
                Website / Social Link <span className="text-red-400">*</span>
              </label>
              <div className="relative">
                <Globe className="w-4 h-4 absolute left-3 top-3 text-stone-400 pointer-events-none" />
                <input
                  type="text"
                  required
                  value={websiteOrSocialLink}
                  onChange={(e) => setWebsiteOrSocialLink(e.target.value)}
                  placeholder="No store yet? Add any link that identifies them — a social media profile, a Drive folder..."
                  className="w-full pl-9 pr-3 py-2.5 rounded-xl text-sm transition-all focus:outline-none focus:ring-1 focus:ring-purple-400"
                  style={{
                    background: 'rgba(10, 10, 13, 0.8)',
                    border: '1px solid var(--border-soft)',
                    color: 'var(--white)',
                  }}
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--lilac)' }}>
                Sector <span className="text-red-400">*</span>
              </label>
              <div className="relative">
                <Briefcase className="w-4 h-4 absolute left-3 top-3 text-stone-400 pointer-events-none" />
                <select
                  required
                  value={sector}
                  onChange={(e) => setSector(e.target.value as ClientSector | '')}
                  className="w-full pl-9 pr-3 py-2.5 rounded-xl text-sm transition-all focus:outline-none focus:ring-1 focus:ring-purple-400 cursor-pointer"
                  style={{
                    background: 'rgba(10, 10, 13, 0.8)',
                    border: '1px solid var(--border-soft)',
                    color: 'var(--white)',
                  }}
                >
                  <option value="">Select sector</option>
                  {SECTOR_OPTIONS.map((option) => <option key={option} value={option}>{option}</option>)}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--lilac)' }}>
                Industry <span className="text-red-400">*</span>
              </label>
              <div className="relative">
                <Briefcase className="w-4 h-4 absolute left-3 top-3 text-stone-400 pointer-events-none" />
                <input
                  type="text"
                  required
                  value={industry}
                  onChange={(e) => {
                    setIndustry(e.target.value);
                    setIsIndustryOpen(true);
                    setActiveIndustryIndex(-1);
                  }}
                  onFocus={() => setIsIndustryOpen(true)}
                  onBlur={() => setIsIndustryOpen(false)}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setIsIndustryOpen(true);
                      setActiveIndustryIndex((current) => Math.min(current + 1, INDUSTRY_OPTIONS.length - 1));
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setActiveIndustryIndex((current) => Math.max(current - 1, 0));
                    } else if (e.key === 'Enter' && isIndustryOpen && activeIndustryIndex >= 0) {
                      e.preventDefault();
                      setIndustry(INDUSTRY_OPTIONS[activeIndustryIndex]);
                      setIsIndustryOpen(false);
                      setActiveIndustryIndex(-1);
                    } else if (e.key === 'Escape') {
                      setIsIndustryOpen(false);
                      setActiveIndustryIndex(-1);
                    }
                  }}
                  placeholder="Select or type an industry"
                  role="combobox"
                  aria-autocomplete="list"
                  aria-expanded={isIndustryOpen}
                  aria-controls="client-industry-options"
                  aria-activedescendant={activeIndustryIndex >= 0 ? `client-industry-option-${activeIndustryIndex}` : undefined}
                  autoComplete="off"
                  className="w-full pl-9 pr-9 py-2.5 rounded-xl text-sm transition-all focus:outline-none focus:ring-1 focus:ring-purple-400"
                  style={{
                    background: 'rgba(10, 10, 13, 0.8)',
                    border: '1px solid var(--border-soft)',
                    color: 'var(--white)',
                  }}
                />
                <ChevronDown className="w-4 h-4 absolute right-3 top-3 text-stone-400 pointer-events-none" />
                {isIndustryOpen && (
                  <div
                    id="client-industry-options"
                    role="listbox"
                    className="absolute z-30 mt-1 w-full overflow-hidden rounded-xl py-1 shadow-xl"
                    style={{
                      background: 'rgb(18, 16, 24)',
                      border: '1px solid var(--border-soft)',
                    }}
                  >
                    {INDUSTRY_OPTIONS.map((option, index) => (
                      <button
                        key={option}
                        id={`client-industry-option-${index}`}
                        type="button"
                        role="option"
                        aria-selected={industry === option}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          setIndustry(option);
                          setIsIndustryOpen(false);
                          setActiveIndustryIndex(-1);
                        }}
                        onMouseEnter={() => setActiveIndustryIndex(index)}
                        className="w-full px-3 py-2.5 text-left text-sm transition-colors hover:bg-purple-500/20"
                        style={{
                          background: activeIndustryIndex === index ? 'rgba(168, 85, 247, 0.18)' : 'transparent',
                          color: 'var(--white)',
                        }}
                      >
                        {option}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--lilac)' }}>
              Company <span className="text-red-400">*</span>
            </label>
            <div className="relative">
              <Building2 className="w-4 h-4 absolute left-3 top-3 text-stone-400 pointer-events-none" />
              <select
                required
                value={company}
                onChange={(e) => setCompany(e.target.value as ClientCompanyId | '')}
                className="w-full pl-9 pr-3 py-2.5 rounded-xl text-sm transition-all focus:outline-none focus:ring-1 focus:ring-purple-400 cursor-pointer"
                style={{
                  background: 'rgba(10, 10, 13, 0.8)',
                  border: '1px solid var(--border-soft)',
                  color: 'var(--white)',
                }}
              >
                <option value="">Select company</option>
                {CLIENT_COMPANY_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--lilac)' }}>
              Phone Number
            </label>
            <div className="relative">
              <Phone className="w-4 h-4 absolute left-3 top-3 text-stone-400 pointer-events-none" />
              <input
                type="tel"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                placeholder="e.g. +966 5X XXX XXXX"
                className="w-full pl-9 pr-3 py-2.5 rounded-xl text-sm transition-all focus:outline-none focus:ring-1 focus:ring-purple-400"
                style={{
                  background: 'rgba(10, 10, 13, 0.8)',
                  border: '1px solid var(--border-soft)',
                  color: 'var(--white)',
                }}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--lilac)' }}>
                Total Contract Value
              </label>
              <div className="relative">
                <DollarSign className="w-4 h-4 absolute left-3 top-3 text-stone-400 pointer-events-none" />
                <input
                  type="number"
                  value={dueValue}
                  onChange={(e) => setDueValue(e.target.value === '' ? '' : Number(e.target.value))}
                  placeholder="e.g. 60000"
                  className="w-full pl-9 pr-3 py-2.5 rounded-xl text-sm transition-all focus:outline-none focus:ring-1 focus:ring-purple-400"
                  style={{
                    background: 'rgba(10, 10, 13, 0.8)',
                    border: '1px solid var(--border-soft)',
                    color: 'var(--white)',
                  }}
                />
              </div>
              <p className="text-[11px] text-stone-400 mt-1">
                The primary value of this engagement.
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--lilac)' }}>
                Contract Start Date
              </label>
              <div className="relative">
                <Calendar className="w-4 h-4 absolute left-3 top-3 text-stone-400 pointer-events-none" />
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => {
                    const newStart = e.target.value;
                    setStartDate(newStart);
                    if (!renewalDateTouched) {
                      setRenewalDate(
                        contractDurationMonths === ''
                          ? addOneYear(newStart)
                          : addMonths(newStart, Number(contractDurationMonths))
                      );
                    }
                  }}
                  className="w-full pl-9 pr-3 py-2.5 rounded-xl text-sm transition-all focus:outline-none focus:ring-1 focus:ring-purple-400"
                  style={{
                    background: 'rgba(10, 10, 13, 0.8)',
                    border: '1px solid var(--border-soft)',
                    color: 'var(--white)',
                  }}
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--lilac)' }}>
                Monthly Retainer (USD/SAR) (optional)
              </label>
              <div className="relative">
                <DollarSign className="w-4 h-4 absolute left-3 top-3 text-stone-400 pointer-events-none" />
                <input
                  type="number"
                  value={contractValue}
                  onChange={(e) => setContractValue(e.target.value === '' ? '' : Number(e.target.value))}
                  placeholder="e.g. 5000"
                  className="w-full pl-9 pr-3 py-2.5 rounded-xl text-sm transition-all focus:outline-none focus:ring-1 focus:ring-purple-400"
                  style={{
                    background: 'rgba(10, 10, 13, 0.8)',
                    border: '1px solid var(--border-soft)',
                    color: 'var(--white)',
                  }}
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--lilac)' }}>
                Contract Duration (months)
              </label>
              <div className="relative">
                <Calendar className="w-4 h-4 absolute left-3 top-3 text-stone-400 pointer-events-none" />
                <input
                  type="number"
                  min={1}
                  value={contractDurationMonths}
                  onChange={(e) => {
                    const value = e.target.value === '' ? '' : Number(e.target.value);
                    setContractDurationMonths(value);
                    if (!renewalDateTouched) {
                      setRenewalDate(value === '' ? addOneYear(startDate) : addMonths(startDate, Number(value)));
                    }
                  }}
                  placeholder="e.g. 12"
                  className="w-full pl-9 pr-3 py-2.5 rounded-xl text-sm transition-all focus:outline-none focus:ring-1 focus:ring-purple-400"
                  style={{
                    background: 'rgba(10, 10, 13, 0.8)',
                    border: '1px solid var(--border-soft)',
                    color: 'var(--white)',
                  }}
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--lilac)' }}>
                Remaining Amount (optional)
              </label>
              <div className="relative">
                <DollarSign className="w-4 h-4 absolute left-3 top-3 text-stone-400 pointer-events-none" />
                <input
                  type="number"
                  value={remainingValue}
                  onChange={(e) => setRemainingValue(e.target.value === '' ? '' : Number(e.target.value))}
                  placeholder="e.g. 60000"
                  className="w-full pl-9 pr-3 py-2.5 rounded-xl text-sm transition-all focus:outline-none focus:ring-1 focus:ring-purple-400"
                  style={{
                    background: 'rgba(10, 10, 13, 0.8)',
                    border: '1px solid var(--border-soft)',
                    color: 'var(--white)',
                  }}
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--lilac)' }}>
                Renewal Date
              </label>
              <div className="relative">
                <Calendar className="w-4 h-4 absolute left-3 top-3 text-stone-400 pointer-events-none" />
                <input
                  type="date"
                  value={renewalDate}
                  onChange={(e) => {
                    setRenewalDate(e.target.value);
                    setRenewalDateTouched(true);
                  }}
                  className="w-full pl-9 pr-3 py-2.5 rounded-xl text-sm transition-all focus:outline-none focus:ring-1 focus:ring-purple-400"
                  style={{
                    background: 'rgba(10, 10, 13, 0.8)',
                    border: '1px solid var(--border-soft)',
                    color: 'var(--white)',
                  }}
                />
              </div>
              <p className="text-[11px] text-stone-400 mt-1">
                Auto-calculated from Start Date + Contract Duration (or one year, if duration is
                left blank). Adjust if needed.
              </p>
            </div>
          </div>

          {/* Only for the AM Renewal page's own "New Client" event — owner's 2026-12-05 request
              for "جهة الدفع" (Paid To) here too, same as a renewal payment already has. The
              ordinary Client Onboarding flow never collects a payment at registration, so this
              never shows there. */}
          {isAmRenewalEvent && (
            <div>
              <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--lilac)' }}>
                Paid To
              </label>
              <select
                value={paymentChannel}
                onChange={(e) => setPaymentChannel(e.target.value as RenewalPaymentChannel)}
                className="w-full px-3 py-2.5 rounded-xl text-sm transition-all focus:outline-none focus:ring-1 focus:ring-purple-400"
                style={{
                  background: 'rgba(10, 10, 13, 0.8)',
                  border: '1px solid var(--border-soft)',
                  color: 'var(--white)',
                }}
              >
                <option value="">Select...</option>
                {PAYMENT_CHANNEL_OPTIONS.map((c) => (
                  <option key={c} value={c}>
                    {PAYMENT_CHANNEL_LABELS[c]}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--lilac)' }}>
              Services <span className="text-red-400">*</span>
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {CLIENT_SERVICE_OPTIONS.filter((opt) => opt.group === 'main').map((opt) => {
                const isSelected = opt.value === 'comprehensive'
                  ? COMPREHENSIVE_SERVICES.every((s) => selectedServices.includes(s))
                  : selectedServices.includes(opt.value);
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => toggleService(opt.value)}
                    className="px-3 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 justify-center"
                    style={
                      isSelected
                        ? { background: 'rgba(123, 47, 247, 0.3)', color: 'var(--purple-light)', border: '1px solid var(--purple)' }
                        : { background: 'rgba(10, 10, 13, 0.8)', color: 'var(--grey)', border: '1px solid var(--border-soft)' }
                    }
                  >
                    <Layers className="w-3.5 h-3.5" />
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--lilac)' }}>
              Other Services
            </label>
            <p className="text-[11px] text-stone-400 mb-1.5">
              Optional add-ons — independent of شاملة and every other service above. Anything not
              listed can be added as free text below.
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-2">
              {CLIENT_SERVICE_OPTIONS.filter((opt) => opt.group === 'other').map((opt) => {
                const isSelected = selectedServices.includes(opt.value as ServiceType);
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => toggleService(opt.value)}
                    className="px-3 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 justify-center"
                    style={
                      isSelected
                        ? { background: 'rgba(123, 47, 247, 0.3)', color: 'var(--purple-light)', border: '1px solid var(--purple)' }
                        : { background: 'rgba(10, 10, 13, 0.8)', color: 'var(--grey)', border: '1px solid var(--border-soft)' }
                    }
                  >
                    <Layers className="w-3.5 h-3.5" />
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={customServiceInput}
                onChange={(e) => setCustomServiceInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addCustomService();
                  }
                }}
                placeholder="Add another service..."
                className="flex-1 px-3 py-2 rounded-xl text-xs transition-all focus:outline-none focus:ring-1 focus:ring-purple-400"
                style={{
                  background: 'rgba(10, 10, 13, 0.8)',
                  border: '1px solid var(--border-soft)',
                  color: 'var(--white)',
                }}
              />
              <button
                type="button"
                onClick={addCustomService}
                className="px-3 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1"
                style={{ background: 'rgba(123, 47, 247, 0.3)', color: 'var(--purple-light)', border: '1px solid var(--purple)' }}
              >
                <Plus className="w-3.5 h-3.5" />
                Add
              </button>
            </div>
            {customServices.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-2">
                {customServices.map((service) => (
                  <span
                    key={service}
                    className="px-2 py-1 rounded-lg text-[11px] font-medium flex items-center gap-1.5"
                    style={{ background: 'rgba(10, 10, 13, 0.8)', color: 'var(--grey)', border: '1px solid var(--border-soft)' }}
                  >
                    {service}
                    <button
                      type="button"
                      onClick={() => removeCustomService(service)}
                      className="text-stone-400 hover:text-white"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--lilac)' }}>
              Signed Contract (optional)
            </label>
            <input
              ref={contractFileInputRef}
              type="file"
              onChange={handleContractFileSelect}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => contractFileInputRef.current?.click()}
              className="w-full flex items-center gap-2 px-3 py-2.5 rounded-xl text-sm transition-all"
              style={{
                background: 'rgba(10, 10, 13, 0.9)',
                border: contractFile ? '1px solid var(--purple)' : '1px solid var(--border-soft)',
                color: contractFile ? 'var(--purple-light)' : 'var(--grey)',
              }}
            >
              <FileSignature className="w-4 h-4 shrink-0" />
              <span className="truncate">
                {contractFile ? contractFile.name : 'Upload the signed contract now, or add it later from the client dashboard...'}
              </span>
            </button>
            {contractFileError && <p className="text-[11px] text-red-400 mt-1">{contractFileError}</p>}
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--lilac)' }}>
              Sales Brief (optional)
            </label>
            <div className="relative">
              <StickyNote className="w-4 h-4 absolute left-3 top-3 text-purple-400 pointer-events-none" />
              <textarea
                value={salesBrief}
                onChange={(e) => setSalesBrief(e.target.value)}
                rows={2}
                placeholder="Any extra info about this client..."
                className="w-full pl-9 pr-3 py-2.5 rounded-xl text-sm transition-all focus:outline-none focus:ring-1 focus:ring-purple-400"
                style={{
                  background: 'rgba(10, 10, 13, 0.9)',
                  border: '1px solid var(--border-soft)',
                  color: 'var(--white)',
                }}
              />
            </div>
          </div>

          {/* Account Management Lead is no longer manually pickable by any role — it always
              auto-resolves via soleActiveAmTeamLeadId (see above). */}

          {isManagementForm && (
            <div>
              <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--lilac)' }}>Account Manager (optional)</label>
              <select value={amAgentId} onChange={(e) => setAmAgentId(e.target.value)} className="w-full px-3 py-2.5 rounded-xl text-sm bg-stone-950 text-white border border-purple-900/40">
                <option value="">-- Unassigned --</option>
                {amTeamLeaders.map((leader) => (
                  <option key={leader.id} value={leader.id}>{leader.name} (Team Leader)</option>
                ))}
                {amAgents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
              </select>
              <p className="text-[11px] text-stone-400 mt-1">
                The person actually responsible for this account's day-to-day work — an AM Team
                Leader can self-assign here instead of delegating to an Agent.
              </p>
            </div>
          )}

          <div className="pt-2 flex flex-wrap items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-medium transition-colors"
              style={{
                background: 'rgba(255, 255, 255, 0.05)',
                color: 'var(--grey)',
                border: '1px solid var(--border-soft)',
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-5 py-2.5 rounded-xl text-xs font-bold transition-all shadow-lg flex items-center gap-2"
              style={{
                background: 'var(--gradient-badge)',
                color: 'var(--white)',
                border: '1px solid var(--border-strong)',
                opacity: isSubmitting ? 0.7 : 1,
              }}
            >
              <Sparkles className="w-3.5 h-3.5" />
              {isSubmitting ? 'Registering...' : 'Register Client'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
