# Claude Usage Monitor 🔮

Extensión de Chrome que muestra el porcentaje de uso de tu sesión de Claude.ai en tiempo real mediante un badge flotante.

---

## 🚀 Instalación (modo desarrollador)

1. **Descarga y descomprime** esta carpeta en tu computador.

2. **Abre Chrome** y ve a: `chrome://extensions/`

3. **Activa el Modo Desarrollador** (toggle en la esquina superior derecha).

4. Haz clic en **"Cargar extensión sin empaquetar"** (Load unpacked).

5. **Selecciona la carpeta** `claude-usage-extension`.

6. ¡Listo! La extensión aparece instalada. Abre `claude.ai` y verás el badge flotante.

---

## 🎯 Cómo funciona

| Característica | Detalle |
|---|---|
| **Badge flotante** | Aparece en claude.ai con el % de uso visible siempre |
| **Actualización automática** | Se refresca cada 2 minutos automáticamente |
| **Botón de refresh** | Haz clic en el ícono ↻ del badge para actualizar ahora |
| **Popup** | Haz clic en el ícono de la extensión en Chrome para ver detalles |
| **Arrastrable** | Puedes mover el badge a cualquier posición de la pantalla |
| **Colores** | 🟢 Verde: <50% · 🟡 Amarillo: 50-80% · 🔴 Rojo: >80% |

---

## 📌 Notas importantes

- La extensión **solo funciona mientras estás en claude.ai**
- El dato viene de la misma barra de progreso que ves en `claude.ai/settings/billing`
- Si el porcentaje muestra `--`, ve a `claude.ai/settings/billing` una vez para que se inicialice
- Anthropic no expone una API pública para este dato; la extensión lo lee del DOM

---

## 🛠 Archivos

```
claude-usage-extension/
├── manifest.json      # Configuración de la extensión
├── content.js         # Script que corre en claude.ai y lee el %
├── content.css        # Estilos del badge flotante
├── background.js      # Service worker (polling y badge de Chrome)
├── popup.html         # Popup al hacer clic en el ícono
├── popup.js           # Lógica del popup
└── icons/
    ├── icon16.png
    ├── icon48.png
    └── icon128.png
```
