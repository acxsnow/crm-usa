"""Revisa la configuración del correo saliente y manda un correo de prueba.

Sirve para comprobar las variables de Render (EMAIL_PROVIDER, EMAIL_FROM y
SMTP_*) sin invitar a nadie ni pedir una firma. A diferencia de la app, que
registra el fallo y sigue, aquí el error de Google se muestra completo.

Uso, desde la Shell del servicio de la API en Render:
    python -m scripts.probar_correo                       # solo revisa la configuración
    python -m scripts.probar_correo --to alguien@correo.com   # además manda el correo de prueba

La contraseña nunca se imprime.
"""
import argparse
import smtplib
import sys
from datetime import datetime, timezone

from app.core.config import get_settings
from app.modules.notifications.email import EmailConfigurationError, _send_smtp, check_smtp_credentials


def revisar() -> list[str]:
    """Lo que está mal en la configuración, en palabras; vacío si sirve."""
    s = get_settings()
    problemas = []
    if s.EMAIL_PROVIDER != "smtp":
        problemas.append(f"EMAIL_PROVIDER es «{s.EMAIL_PROVIDER}»: con eso no sale ningún correo (debe ser «smtp»).")
    try:
        check_smtp_credentials()
    except EmailConfigurationError as exc:
        problemas.append(str(exc))
    if " " in s.SMTP_PASSWORD:
        problemas.append("SMTP_PASSWORD tiene espacios: la contraseña de aplicación de Google se pega sin espacios.")
    if not s.EMAIL_FROM or "example.com" in s.EMAIL_FROM:
        problemas.append(f"EMAIL_FROM es «{s.EMAIL_FROM}»: pon la cuenta que envía, p. ej. «Delta HVAC <cuenta@dominio.com>».")
    elif s.SMTP_USERNAME and s.SMTP_USERNAME.lower() not in s.EMAIL_FROM.lower():
        problemas.append(f"EMAIL_FROM ({s.EMAIL_FROM}) no es la cuenta SMTP ({s.SMTP_USERNAME}): Google lo cambia "
                         "por la cuenta o lo rechaza, salvo que sea un alias configurado en esa cuenta.")
    return problemas


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--to", help="a quién mandar el correo de prueba")
    args = ap.parse_args()
    s = get_settings()
    print(f"EMAIL_PROVIDER={s.EMAIL_PROVIDER}  EMAIL_FROM={s.EMAIL_FROM}")
    print(f"SMTP_HOST={s.SMTP_HOST}:{s.SMTP_PORT}  TLS={s.SMTP_USE_TLS}  SMTP_USERNAME={s.SMTP_USERNAME or '(vacío)'}  "
          f"SMTP_PASSWORD={'(puesta, ' + str(len(s.SMTP_PASSWORD)) + ' caracteres)' if s.SMTP_PASSWORD else '(vacía)'}")
    problemas = revisar()
    for p in problemas:
        print("  ✗", p)
    if problemas:
        return 1
    print("  ✓ la configuración se ve bien")
    if not args.to:
        return 0
    try:
        _send_smtp(args.to, "Prueba de correo de PAP.CRM",
                   f"Este es un correo de prueba de PAP.CRM.\nEnviado: {datetime.now(timezone.utc):%Y-%m-%d %H:%M} UTC.")
    except smtplib.SMTPAuthenticationError as exc:
        print(f"  ✗ Google rechazó el usuario o la contraseña ({exc.smtp_code}). Usa una contraseña de aplicación "
              "(no la clave normal) y revisa que la cuenta tenga la verificación en dos pasos.")
        return 1
    except Exception as exc:  # noqa: BLE001 - se muestra tal cual para diagnosticar
        print(f"  ✗ No salió: {type(exc).__name__}: {exc}")
        return 1
    print(f"  ✓ correo de prueba enviado a {args.to}: revisa la bandeja (y el spam)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
