import {
  BookOpen,
  Button,
  Field,
  FieldLabel,
  Icon,
  Input,
  Modal,
  Text,
  Trash2,
  Upload,
  cn,
} from "@tranquility/design-system";
import {
  BOOK_COVER_EXTENSIONS,
  type Book,
  type BookCoverExtension,
  MAX_BOOK_COVER_BYTES,
  type UpdateBookInput,
} from "@tranquility/shared";
import { type ChangeEvent, type FormEvent, useEffect, useId, useRef, useState } from "react";
import { BookCoverImage } from "./BookCoverImage.js";
import { BOOK_SPINE_SHADOW_CLASS, COVER_TONE_STYLES, getBookCoverUrl } from "./coverTones.js";

const COVER_MIME_BY_EXT: Readonly<Record<string, string>> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml",
  avif: "image/avif",
};

const COVER_EXT_BY_MIME: Readonly<Record<string, BookCoverExtension>> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/svg+xml": "svg",
  "image/avif": "avif",
};

interface PendingCover {
  bytesBase64: string;
  ext: BookCoverExtension;
  dataUrl: string;
}

export interface BookDetailsModalProps {
  book: Book;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (bookId: string, patch: UpdateBookInput) => Promise<Book> | Book;
}

function resolveCoverExt(file: File): BookCoverExtension | null {
  const fromMime = file.type ? COVER_EXT_BY_MIME[file.type.toLowerCase()] : undefined;
  if (fromMime) {
    return fromMime;
  }
  const nameMatch = /\.([a-z0-9]+)$/i.exec(file.name);
  const ext = nameMatch?.[1]?.toLowerCase().replace("jpeg", "jpg");
  if (ext && (BOOK_COVER_EXTENSIONS as readonly string[]).includes(ext) && ext !== "jpeg") {
    return ext as BookCoverExtension;
  }
  return null;
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const chunks: string[] = [];
  for (let index = 0; index < bytes.length; index += chunkSize) {
    const chunk = bytes.subarray(index, index + chunkSize);
    chunks.push(String.fromCharCode(...chunk));
  }
  return btoa(chunks.join(""));
}

async function readFileBytes(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === "function") {
    return new Uint8Array(await file.arrayBuffer());
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error("Unable to read cover image."));
    reader.readAsArrayBuffer(file);
  });
}

/**
 * Edit Book dialog for Library-level metadata and cover replacement.
 */
export function BookDetailsModal(props: BookDetailsModalProps) {
  if (!props.open) {
    return null;
  }
  return (
    <BookDetailsModalDialog
      key={props.book.id}
      book={props.book}
      onOpenChange={props.onOpenChange}
      onSave={props.onSave}
    />
  );
}

interface BookDetailsModalDialogProps {
  book: Book;
  onOpenChange: (open: boolean) => void;
  onSave: (bookId: string, patch: UpdateBookInput) => Promise<Book> | Book;
}

function BookDetailsModalDialog({ book, onOpenChange, onSave }: BookDetailsModalDialogProps) {
  const idPrefix = useId();
  const titleId = `${idPrefix}-title`;
  const authorId = `${idPrefix}-author`;
  const categoryId = `${idPrefix}-category`;
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const coverReadSeqRef = useRef(0);
  const [title, setTitle] = useState(book.title);
  const [author, setAuthor] = useState(book.author);
  const [category, setCategory] = useState(book.category);
  const [pendingCover, setPendingCover] = useState<PendingCover | null>(null);
  const [removeCover, setRemoveCover] = useState(false);
  const [readingCover, setReadingCover] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(
    () => () => {
      coverReadSeqRef.current += 1;
    },
    [],
  );

  const existingCoverUrl = removeCover ? null : getBookCoverUrl(book);
  const previewUrl = pendingCover?.dataUrl ?? existingCoverUrl;
  const tone = COVER_TONE_STYLES[book.coverTone];
  const saveDisabled = saving || readingCover;

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && saving) {
      return;
    }
    onOpenChange(nextOpen);
  };

  const handleCoverFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }
    const seq = ++coverReadSeqRef.current;
    setReadingCover(false);
    setErrorMessage(null);
    if (file.size > MAX_BOOK_COVER_BYTES) {
      setErrorMessage("Cover image must be 20 MB or smaller.");
      return;
    }
    const ext = resolveCoverExt(file);
    if (!ext) {
      setErrorMessage("Choose a JPEG, PNG, WebP, GIF, SVG, or AVIF image.");
      return;
    }
    setReadingCover(true);
    try {
      const bytes = await readFileBytes(file);
      if (seq !== coverReadSeqRef.current) {
        return;
      }
      if (bytes.length === 0) {
        setErrorMessage("Cover image cannot be empty.");
        return;
      }
      if (bytes.length > MAX_BOOK_COVER_BYTES) {
        setErrorMessage("Cover image must be 20 MB or smaller.");
        return;
      }
      const bytesBase64 = bytesToBase64(bytes);
      setPendingCover({
        bytesBase64,
        ext,
        dataUrl: `data:${COVER_MIME_BY_EXT[ext] ?? "application/octet-stream"};base64,${bytesBase64}`,
      });
      setRemoveCover(false);
    } catch {
      if (seq === coverReadSeqRef.current) {
        setErrorMessage("Unable to read cover image.");
      }
    } finally {
      if (seq === coverReadSeqRef.current) {
        setReadingCover(false);
      }
    }
  };

  const handleRemoveCover = () => {
    coverReadSeqRef.current += 1;
    setReadingCover(false);
    setPendingCover(null);
    setRemoveCover(true);
    setErrorMessage(null);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving || readingCover) {
      return;
    }
    setSaving(true);
    setErrorMessage(null);
    const patch: UpdateBookInput = {
      title: title.trim() || "Untitled Book",
      author: author.trim() || "Unknown Author",
      category: category.trim() || "General",
      ...(pendingCover
        ? { cover: { bytesBase64: pendingCover.bytesBase64, ext: pendingCover.ext } }
        : removeCover
          ? { cover: null }
          : {}),
    };
    try {
      await onSave(book.id, patch);
      onOpenChange(false);
    } catch {
      setErrorMessage("Unable to update Book details.");
    } finally {
      setSaving(false);
    }
  };

  const hasRemovableCover = previewUrl !== null;

  return (
    <Modal
      open={true}
      onOpenChange={handleOpenChange}
      aria-label="Edit Book Details"
      closeOnBackdropClick={!saving}
      className="max-w-md"
    >
      <form onSubmit={(event) => void handleSubmit(event)} className="flex flex-col gap-gutter-md">
        <div className="flex flex-col gap-gutter-xs">
          <Text as="h2" variant="title-md">
            Edit Book Details
          </Text>
          <Text variant="ui-md" tone="muted">
            Update how this Book appears in your Library.
          </Text>
        </div>

        <div className="flex items-start gap-gutter-md">
          <div
            aria-hidden="true"
            className={cn(
              "w-24 aspect-[2/3] rounded-sm overflow-hidden shrink-0 border border-outline-variant/60 flex items-center justify-center",
              BOOK_SPINE_SHADOW_CLASS,
            )}
            style={{ backgroundColor: tone.background, color: tone.foreground }}
          >
            {previewUrl ? (
              <BookCoverImage src={previewUrl} alt="" data-testid="book-details-cover-preview" />
            ) : (
              <Icon icon={BookOpen} size="lg" />
            )}
          </div>
          <div className="flex flex-col items-start gap-gutter-sm min-w-0 flex-1">
            <Text variant="label-md" tone="muted">
              Cover
            </Text>
            <div className="flex flex-wrap items-center gap-gutter-sm">
              <Button
                variant="secondary"
                size="sm"
                disabled={saving || readingCover}
                onClick={() => fileInputRef.current?.click()}
              >
                <Icon icon={Upload} size="xs" />
                <span>Replace cover</span>
              </Button>
              {hasRemovableCover ? (
                <Button
                  variant="utility"
                  size="sm"
                  disabled={saving || readingCover}
                  className="text-error hover:bg-error-container/40"
                  onClick={handleRemoveCover}
                >
                  <Icon icon={Trash2} size="xs" />
                  <span>Remove cover</span>
                </Button>
              ) : null}
            </div>
            <Input
              ref={fileInputRef}
              type="file"
              accept=".jpg,.jpeg,.png,.webp,.gif,.svg,.avif,image/jpeg,image/png,image/webp,image/gif,image/svg+xml,image/avif"
              aria-label="Choose cover image"
              className="hidden"
              onChange={(event) => void handleCoverFileChange(event)}
            />
            <Text variant="label-sm" tone="muted">
              {readingCover ? "Reading cover…" : "JPEG, PNG, WebP, GIF, SVG, or AVIF · max 20 MB"}
            </Text>
          </div>
        </div>

        <Field>
          <FieldLabel htmlFor={titleId}>Title</FieldLabel>
          <Input
            id={titleId}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            disabled={saving}
          />
        </Field>

        <Field>
          <FieldLabel htmlFor={authorId}>Author</FieldLabel>
          <Input
            id={authorId}
            value={author}
            onChange={(event) => setAuthor(event.target.value)}
            disabled={saving}
          />
        </Field>

        <Field>
          <FieldLabel htmlFor={categoryId}>Category</FieldLabel>
          <Input
            id={categoryId}
            value={category}
            onChange={(event) => setCategory(event.target.value)}
            disabled={saving}
          />
        </Field>

        {errorMessage ? (
          <Text role="alert" variant="ui-md" tone="error">
            {errorMessage}
          </Text>
        ) : null}

        <div className="flex items-center justify-end gap-gutter-sm">
          <Button variant="tertiary" disabled={saving} onClick={() => handleOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={saveDisabled}>
            {saving ? "Saving..." : "Save Changes"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
