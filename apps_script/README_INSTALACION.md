# Guía de Instalación en Google Apps Script (`900_KPI_OPERACIONES`)

## 1. Cargar los scripts en el libro consolidador
1. Abre el libro **`900_KPI_OPERACIONES`** en Google Sheets.
2. Ve al menú **Extensiones > Apps Script**.
3. En la configuración del proyecto (ícono de engranaje), marca **"Mostrar el archivo de manifiesto `appsscript.json` en el editor"** y reemplaza su contenido con el de `appsscript.json`.
4. Crea los archivos de script (con el botón **+**):
   * `Config.gs`
   * `ETL.gs`
   * `WebApp.gs`
5. Crea un archivo HTML llamado `Index` (`Index.html`) y pega el contenido de `Index.html`.
6. Guarda todo (`Ctrl + S`).

## 2. Permisos iniciales y Trigger automático
1. Vuelve al libro `900_KPI_OPERACIONES` y recarga la página.
2. Aparecerá el menú superior **KPI Operaciones**.
3. Haz clic en **KPI Operaciones > Sincronizar Datos Ahora (ETL)** para autorizar el acceso a los tres libros fuente (`410_PROCESO`, `800_EQUIPOS`, `700_TRABAJADOR`).
4. Luego haz clic en **KPI Operaciones > Instalar Trigger Diario (06:00 AM)** para que los datos se actualicen solos cada mañana.

## 3. Publicar la Web App para Gerencia
1. En el editor de Apps Script, haz clic en **Implementar > Nueva implementación**.
2. Selecciona tipo **Aplicación web**.
3. En **Ejecutar como**: `Yo` (tu cuenta con acceso a los libros).
4. En **Quién tiene acceso**: `Cualquier usuario de [tu organización]` (o restringido a las cuentas de gerencia según tu Google Workspace).
5. Haz clic en **Implementar** y copia la URL generada para compartirla con gerencia.
