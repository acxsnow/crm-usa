import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { shrinkImage } from "@/lib/shrinkImage";

/** Fotos HEIC/HEIF del celular: el servidor las convierte a JPEG. */
export const HEIC_ACCEPT = "image/heic,image/heif,.heic,.heif";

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
  const [dragging, setDragging] = useState(false);

  const entregar = async (recibidos: File[]) => {
    let files = recibidos;
    if (files.length === 0) return;
    if (!multiple) files = files.slice(0, 1);
    if (shrink) files = await Promise.all(files.map((f) => shrinkImage(f)));
    if (onFiles) onFiles(files);
    if (onFile) onFile(files[0]);
  };

  const clase = [className, dragging ? draggingClassName : ""].filter(Boolean).join(" ");
  return (
    <label className={clase || undefined}
      onDragOver={(e) => { if (disabled) return; e.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (disabled) return;
        void entregar(Array.from(e.dataTransfer.files));
      }}>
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
