import { useState, type DragEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { shrinkImage } from "@/lib/shrinkImage";

/** Fotos HEIC/HEIF del celular: el servidor las convierte a JPEG. */
export const HEIC_ACCEPT = "image/heic,image/heif,.heic,.heif";

/** ¿El archivo cumple el `accept` del input? (extensión, tipo/* o tipo exacto). */
export function fileMatchesAccept(file: File, accept: string): boolean {
  const tokens = accept.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (tokens.length === 0 || tokens.includes("*")) return true;
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  return tokens.some((tk) => {
    if (tk.startsWith(".")) return name.endsWith(tk);
    if (tk.endsWith("/*")) return type.startsWith(tk.slice(0, -1));
    return type === tk;
  });
}

/** Arrastrar y soltar reutilizable: filtra por `accept` y entrega los archivos válidos (o [] si ninguno). */
export function useFileDrop({ accept, disabled = false, onFiles }: {
  accept: string;
  disabled?: boolean;
  onFiles: (fs: File[]) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const dropProps = {
    onDragOver: (e: DragEvent<HTMLElement>) => { if (disabled) return; e.preventDefault(); setDragging(true); },
    onDragLeave: (e: DragEvent<HTMLElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
    },
    onDrop: (e: DragEvent<HTMLElement>) => {
      e.preventDefault();
      setDragging(false);
      if (disabled) return;
      onFiles(Array.from(e.dataTransfer.files).filter((f) => fileMatchesAccept(f, accept)));
    },
  };
  return { dragging, dropProps };
}

/**
 * Punto de subida común: elegir con el selector o arrastrar y soltar desde el
 * PC. Las fotos se reducen antes de entregarse (`shrink`); lo demás pasa igual.
 * Se ve como lo decidan `className` (la etiqueta) y `children`.
 */
export function FileDrop({
  accept, onFile, onFiles, multiple = false, disabled = false, capture, className, draggingClassName = "is-over",
  shrink = true, children, id, name,
}: {
  accept: string;
  onFile?: (f: File) => void;
  onFiles?: (fs: File[]) => void;
  multiple?: boolean;
  disabled?: boolean;
  capture?: "environment";
  className?: string;
  draggingClassName?: string;
  shrink?: boolean;
  children: ReactNode;
  id?: string;
  name?: string;
}) {
  const entregar = async (recibidos: File[]) => {
    let files = recibidos;
    if (files.length === 0) return;
    if (!multiple) files = files.slice(0, 1);
    if (shrink) files = await Promise.all(files.map((f) => shrinkImage(f)));
    if (onFiles) onFiles(files);
    if (onFile) onFile(files[0]);
  };

  const { dragging, dropProps } = useFileDrop({
    accept, disabled, onFiles: (fs) => { void entregar(fs); },
  });

  const clase = [className, dragging ? draggingClassName : ""].filter(Boolean).join(" ");
  return (
    <label className={clase || undefined} {...dropProps}>
      {children}
      <input type="file" hidden id={id} name={name} accept={accept} multiple={multiple} disabled={disabled}
        {...(capture ? { capture } : {})}
        onChange={(e) => {
          // Se copia antes de limpiar el input: `files` es una lista viva.
          const copia = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (!disabled) void entregar(copia);
        }} />
    </label>
  );
}

/** Texto de los puntos de subida de formulario: el nombre del archivo o la invitación a elegir/soltar. */
export function DropLabel({ file }: { file?: File | null }) {
  const { t } = useTranslation("common");
  return <strong>{file ? file.name : t("file.dropOrChoose")}</strong>;
}
