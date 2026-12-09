import React, { useRef, useState } from 'react';
import { FileText, Paperclip, Trash2, Loader2 } from 'lucide-react';
import { StagedTaskAttachment } from '../lib/taskOperations';
import { formatTaskAttachmentSize, validateTaskAttachmentFile } from '../lib/taskAttachmentValidation';
import { sha256ForBlob } from '../lib/taskCreateRecovery';

interface TaskAttachmentPickerProps {
  files: StagedTaskAttachment[];
  // Every current caller passes a real useState dispatch (setNewAttachments/setEditAttachments/
  // setDailyLogStagedAttachments), which already supports the functional-update form — widened
  // from a plain `(files) => void` so the eager per-file hashing below can safely update against
  // whatever the staged list looks like at the moment each file finishes hashing, not a value
  // captured (and potentially stale) back when handleFiles started.
  onChange: React.Dispatch<React.SetStateAction<StagedTaskAttachment[]>>;
  disabled?: boolean;
}

export const TaskAttachmentPicker: React.FC<TaskAttachmentPickerProps> = ({ files, onChange, disabled }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  // 2026-12-09: a mobile-picked file (a WhatsApp-shared image, a not-yet-downloaded iCloud/Google
  // Photos original) can go stale between "picked" and "Create/Update Task actually submitted" —
  // the real failure this was built to fix only ever showed up minutes later, as a cryptic raw OS
  // error on the whole form. Reading (hashing) every file right here, the moment it's picked —
  // while the file handle is freshest and the mistake is cheap to fix (just re-pick that one file)
  // — catches that failure immediately and locally instead. hashingCount only gates the UI
  // (spinner + disabled state); onChange still fires immediately with the plain files so nothing
  // about Create/Update Task's own submit flow has to wait for hashing to finish.
  const [hashingCount, setHashingCount] = useState(0);

  const handleFiles = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const selected: File[] = Array.from(event.target.files || []);
    event.target.value = '';
    if (selected.length === 0) return;
    const invalid = selected.map(validateTaskAttachmentFile).find(Boolean);
    if (invalid) {
      setError(invalid);
      return;
    }
    setError(null);
    const staged: StagedTaskAttachment[] = selected.map((file: File) => ({ id: crypto.randomUUID(), file }));
    onChange([...files, ...staged]);

    setHashingCount((count) => count + staged.length);
    await Promise.all(
      staged.map(async (entry) => {
        try {
          const sha256 = await sha256ForBlob(entry.file);
          onChange((current) => current.map((item) => (item.id === entry.id ? { ...item, sha256 } : item)));
        } catch {
          // The file couldn't be read right now (stale mobile file handle, OS hasn't finished
          // materializing it yet). Drop it from the staged list and tell the person immediately,
          // while they can still just re-pick it — instead of letting a much later, confusing
          // Create/Update Task failure be the first sign anything was wrong.
          onChange((current) => current.filter((item) => item.id !== entry.id));
          setError(`Couldn't read "${entry.file.name}" — please try selecting it again.`);
        } finally {
          setHashingCount((count) => count - 1);
        }
      })
    );
  };

  return (
    <div className="space-y-2">
      {files.map((entry) => (
        <div key={entry.id} className="flex items-center gap-2 rounded-lg border border-stone-800 bg-stone-900 px-2.5 py-2">
          {entry.sha256 ? (
            <FileText className="h-4 w-4 shrink-0 text-purple-300" />
          ) : (
            <Loader2 className="h-4 w-4 shrink-0 text-purple-300 animate-spin" aria-label="Verifying file" />
          )}
          <span className="min-w-0 flex-1 truncate text-xs text-stone-200">{entry.file.name}</span>
          <span className="text-[10px] text-stone-500">{formatTaskAttachmentSize(entry.file.size)}</span>
          <button
            type="button"
            onClick={() => onChange(files.filter((file) => file.id !== entry.id))}
            disabled={disabled}
            className="rounded p-1 text-stone-400 hover:text-red-400 disabled:opacity-50"
            title="Remove staged attachment"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
      {error && <p className="text-[11px] font-semibold text-red-400">{error}</p>}
      <input ref={inputRef} type="file" multiple onChange={handleFiles} className="hidden" />
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={disabled}
        className="flex items-center gap-1.5 rounded-lg border border-purple-700/40 bg-purple-900/30 px-3 py-1.5 text-[11px] font-bold text-purple-300 hover:bg-purple-800/50 hover:text-white disabled:opacity-50"
      >
        <Paperclip className="h-3.5 w-3.5" />
        Add attachments
      </button>
    </div>
  );
};
