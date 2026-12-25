'use strict';
// Keep character descriptions, generated prompts, filenames and saved gallery
// names in their original language. Only the UI around those values changes.
(()=>{
  const entries=[
    ['Character Lab','Personagens','Personajes'],
    ['API Central · Character Lab','API Central · Personagens','API Central · Personajes'],
    ['API Central · Playground (Lab)','API Central · Playground (teste)','API Central · Playground (prueba)'],
    ['Loading library…','Carregando biblioteca…','Cargando biblioteca…'],
    ['Opening your local library…','Abrindo sua biblioteca local…','Abriendo tu biblioteca local…'],
    ['Local library','Biblioteca local','Biblioteca local'],
    ['Could not save the current selection.','Não foi possível salvar a seleção atual.','No se pudo guardar la selección actual.'],
    ['Wait for the current operation to finish.','Aguarde a conclusão da operação atual.','Espera a que termine la operación actual.'],
    ['Next draft','Próximo rascunho','Siguiente borrador'],
    [/^Next draft · (\d+\/\d+)$/,'Próximo rascunho · $1','Siguiente borrador · $1'],
    ['1 missing · Retry','Falta 1 · Tentar de novo','Falta 1 · Reintentar'],
    [/^(\d+) missing · Retry$/,'Faltam $1 · Tentar de novo','Faltan $1 · Reintentar'],
    ['Retry','Tentar de novo','Reintentar'],
    ['Missing starter image.','Imagem inicial não encontrada.','No se encontró la imagen inicial.'],
    ['Invalid starter image.','Imagem inicial inválida.','La imagen inicial no es válida.'],
    ['The library changed in another tab. Refresh before editing.','A biblioteca mudou em outra aba. Atualize a página antes de editar.','La biblioteca cambió en otra pestaña. Actualiza la página antes de editar.'],
    [/^Could not open the character library\. (.+)$/,'Não foi possível abrir a biblioteca de personagens. $1','No se pudo abrir la biblioteca de personajes. $1'],
    ['Browser storage is full. Free space or try a smaller batch.','O armazenamento do navegador está cheio. Libere espaço ou tente um lote menor.','El almacenamiento del navegador está lleno. Libera espacio o prueba con un lote más pequeño.'],

    // Source picker and direction controls.
    ['References','Referências','Referencias'],
    ['Videos','Vídeos','Vídeos'],
    ['Photos','Fotos','Fotos'],
    ['Drop videos here or','Solte os vídeos aqui ou','Suelta los vídeos aquí o'],
    ['Drop photos here or','Solte as fotos aqui ou','Suelta las fotos aquí o'],
    ['browse','selecione arquivos','elige archivos'],
    ['MP4 or MOV · One or multiple files','MP4 ou MOV · Um ou mais arquivos','MP4 o MOV · Uno o varios archivos'],
    ['JPG, PNG or WebP · One or multiple files','JPG, PNG ou WebP · Um ou mais arquivos','JPG, PNG o WebP · Uno o varios archivos'],
    ['Source preview','Prévia do original','Vista previa del original'],
    ['Remove source','Remover arquivo de origem','Quitar archivo de origen'],
    ['Add more','Adicionar mais','Añadir más'],
    ['1 selected','1 selecionado','1 seleccionado'],
    [/^(\d+) selected$/,'$1 selecionados','$1 seleccionados'],
    ['Clear all','Limpar tudo','Quitar todo'],
    ['Add video clips and photos in separate batches.','Adicione vídeos e fotos em lotes separados.','Añade vídeos y fotos en lotes separados.'],
    [/^Reading file (\d+) of (\d+)…$/,'Lendo arquivo $1 de $2…','Leyendo archivo $1 de $2…'],
    [/^(.+) is already in this batch\. \((\d+) skipped\)$/,'$1 já está neste lote. ($2 ignorados)','$1 ya está en este lote. ($2 omitidos)'],
    [/^(.+) is already in this batch\.$/,'$1 já está neste lote.','$1 ya está en este lote.'],
    [/^Cannot read (.+)\. Use a browser-compatible file\. \((\d+) skipped\)$/,'Não foi possível ler $1. Use um arquivo compatível com o navegador. ($2 ignorados)','No se pudo leer $1. Usa un archivo compatible con el navegador. ($2 omitidos)'],
    [/^Cannot read (.+)\. Use a browser-compatible file\.$/,'Não foi possível ler $1. Use um arquivo compatível com o navegador.','No se pudo leer $1. Usa un archivo compatible con el navegador.'],
    ['Takes per source','Versões por arquivo','Versiones por archivo'],
    ['How it works','Como funciona','Cómo funciona'],
    ['Motion','Movimento','Movimiento'],
    ['Pose','Pose','Pose'],
    ['Lock camera','Fixar câmera','Fijar cámara'],
    ['Close match','Fiel','Fiel'],
    ['Subtle variation','Variação sutil','Variación sutil'],
    ['Freer','Mais livre','Más libre'],
    ['Second take with the same rhythm and fresh gestures.','Nova versão com o mesmo ritmo e gestos diferentes.','Nueva toma con el mismo ritmo y gestos diferentes.'],
    ['Second take with small changes in timing and transitions.','Nova versão com pequenos ajustes no tempo e nas transições.','Nueva toma con pequeños cambios en los tiempos y las transiciones.'],
    ['Second take with improvised gestures between key beats.','Nova versão com gestos improvisados entre as batidas principais.','Nueva toma con gestos improvisados entre los tiempos principales.'],
    ['Keep the framing and slightly adjust the pose.','Mantém o enquadramento e ajusta levemente a pose.','Mantiene el encuadre y ajusta ligeramente la pose.'],
    ['Match the pose, eye line and crop closely.','Mantém a pose, a direção do olhar e o enquadramento bem próximos do original.','Reproduce fielmente la pose, la dirección de la mirada y el encuadre.'],
    ['Explore a new pose from the same camera position.','Explora uma nova pose com a câmera na mesma posição.','Prueba una pose nueva desde la misma posición de cámara.'],
    ['Extra direction','Instruções extras','Instrucciones adicionales'],
    ['Optional, e.g. turn away and smile back at the camera.','Opcional. Por exemplo, vire de costas e olhe para a câmera sorrindo.','Opcional. Por ejemplo, date la vuelta y vuelve a mirar a la cámara sonriendo.'],
    ['Optional, e.g. keep the phone in the same hand.','Opcional. Por exemplo, mantenha o celular na mesma mão.','Opcional. Por ejemplo, mantén el móvil en la misma mano.'],

    // Subject, outfit and location controls.
    ['Character','Personagem','Personaje'],
    ['Outfit','Roupa','Vestuario'],
    ['Background','Cenário','Fondo'],
    ['Scene','Cenário','Escena'],
    ['Source','Original','Original'],
    ['New character','Novo personagem','Nuevo personaje'],
    ['Edit character','Editar personagem','Editar personaje'],
    ['Save character','Salvar personagem','Guardar personaje'],
    ['Name','Nome','Nombre'],
    ['Character name','Nome do personagem','Nombre del personaje'],
    ['Choose a character','Escolha um personagem','Elige un personaje'],
    ['Original person','Pessoa original','Persona original'],
    ['Keep the source performer','Manter a pessoa do original','Mantener a la persona original'],
    ['Use the person from the source','Usar a pessoa do original','Usar a la persona del original'],
    ['1 identity reference','1 referência de identidade','1 referencia de identidad'],
    [/^(\d+) identity references$/,'$1 referências de identidade','$1 referencias de identidad'],
    ['1 saved references','1 referência salva','1 referencia guardada'],
    [/^(\d+) saved references$/,'$1 referências salvas','$1 referencias guardadas'],
    ['Manage identity references','Gerenciar referências de identidade','Gestionar referencias de identidad'],
    ['Only these cards define the face, body, proportions and markings.','Só estas referências definem o rosto, o corpo, as proporções e as marcas na pele.','Solo estas referencias definen el rostro, el cuerpo, las proporciones y las marcas en la piel.'],
    ['Character pre-prompt','Descrição base do personagem','Descripción base del personaje'],
    ['Distinctive facial features, hair and proportions…','Traços marcantes do rosto, cabelo e proporções…','Rasgos faciales distintivos, pelo y proporciones…'],
    ['Reference images','Imagens de referência','Imágenes de referencia'],
    ['Add images','Adicionar imagens','Añadir imágenes'],
    ['Select what each card defines. Include both face and body coverage. Click an image to toggle it for generation. Drop or paste images here.','Escolha o que cada imagem define. Inclua referências de rosto e corpo. Clique em uma imagem para usá-la ou não na geração. Solte ou cole imagens aqui.','Elige qué define cada imagen. Incluye referencias de rostro y cuerpo. Haz clic en una imagen para incluirla o excluirla de la generación. Suelta o pega imágenes aquí.'],
    ['Add reference','Adicionar referência','Añadir referencia'],
    [/^Reference (\d+)$/,'Referência $1','Referencia $1'],
    [/^Remove reference (\d+)$/,'Remover referência $1','Quitar referencia $1'],
    [/^Role for reference (\d+)$/,'Função da referência $1','Función de la referencia $1'],
    ['Face','Rosto','Rostro'],
    ['Body','Corpo','Cuerpo'],
    ['Both','Ambos','Ambos'],
    ['Edit','Editar','Editar'],
    ['Remove','Remover','Quitar'],
    ['Add','Adicionar','Añadir'],
    ['Describe','Descrever','Describir'],
    ['Rotate','Alternar','Alternar'],
    ['Cycle through backgrounds across clips and batches','Alternar os cenários entre os vídeos e lotes','Alternar los fondos entre vídeos y lotes'],
    ['Keep original','Manter original','Mantener original'],
    ['Keep the background from each source.','Manter o cenário de cada original.','Mantener el fondo de cada original.'],
    ['Keep the clothing from each source.','Manter a roupa de cada original.','Mantener la ropa de cada original.'],
    [/^Starts with (.+) · Changes each take$/,'Começa com $1 · Muda a cada versão','Empieza con $1 · Cambia en cada versión'],
    [/^(.+) · 1 reference$/,'$1 · 1 referência','$1 · 1 referencia'],
    [/^(.+) · (\d+) references$/,'$1 · $2 referências','$1 · $2 referencias'],
    ['Manage scene','Gerenciar cenário','Gestionar fondo'],
    ['Manage outfit','Gerenciar roupa','Gestionar vestuario'],
    ['Describe outfit','Descrever roupa','Describir vestuario'],
    ['Describe scene','Descrever cenário','Describir fondo'],
    ['Describe the new location, sunlight and furnishings…','Descreva o novo local, a luz do sol e os móveis…','Describe el nuevo lugar, la luz del sol y los muebles…'],
    ['Describe the cut, colors, fabric and lettering…','Descreva o corte, as cores, o tecido e as letras…','Describe el corte, los colores, la tela y las letras…'],
    ['New outfit','Nova roupa','Nuevo vestuario'],
    ['New background','Novo cenário','Nuevo fondo'],
    ['Edit outfit','Editar roupa','Editar vestuario'],
    ['Edit background','Editar cenário','Editar fondo'],
    ['Name this outfit','Nome da roupa','Nombre del vestuario'],
    ['Name this background','Nome do cenário','Nombre del fondo'],
    ['Save outfit','Salvar roupa','Guardar vestuario'],
    ['Save background','Salvar cenário','Guardar fondo'],
    ['Add multiple angles of the same outfit. Drop or paste images here.','Adicione vários ângulos da mesma roupa. Solte ou cole imagens aqui.','Añade varios ángulos del mismo vestuario. Suelta o pega imágenes aquí.'],
    ['Add multiple angles of the same background. Drop or paste images here.','Adicione vários ângulos do mesmo cenário. Solte ou cole imagens aqui.','Añade varios ángulos del mismo fondo. Suelta o pega imágenes aquí.'],
    ['Details to preserve','Detalhes a preservar','Detalles que conservar'],
    ['Optional details about design or lighting…','Detalhes opcionais sobre o design ou a iluminação…','Detalles opcionales de diseño o iluminación…'],
    ['Use JPG, PNG or WebP images up to 20 MB each.','Use imagens JPG, PNG ou WebP de até 20 MB cada.','Usa imágenes JPG, PNG o WebP de hasta 20 MB cada una.'],
    ['Enter a name and select at least one reference.','Digite um nome e selecione pelo menos uma referência.','Escribe un nombre y selecciona al menos una referencia.'],
    ['Choose a distinct name for this entry.','Escolha um nome diferente para este item.','Elige un nombre distinto para este elemento.'],
    [/^Remove (.+) from this local library\? Your original files and drafts stay saved\.$/,'Remover $1 desta biblioteca local? Seus arquivos originais e rascunhos continuarão salvos.','¿Quieres quitar $1 de esta biblioteca local? Tus archivos originales y borradores se conservarán.'],
    // Model discovery.
    ['Generation model','Modelo de geração','Modelo de generación'],
    ['Browse','Explorar','Explorar'],
    ['Model and provider','Modelo e provedor','Modelo y proveedor'],
    ['Compatible video models','Modelos de vídeo compatíveis','Modelos de vídeo compatibles'],
    ['Compatible image models','Modelos de imagem compatíveis','Modelos de imagen compatibles'],
    ['Search models','Buscar modelos','Buscar modelos'],
    ['Search by model, provider or ID','Busque por modelo, provedor ou ID','Busca por modelo, proveedor o ID'],
    ['Filter by provider','Filtrar por provedor','Filtrar por proveedor'],
    ['All providers','Todos os provedores','Todos los proveedores'],
    ['Filter by moderation','Filtrar por moderação','Filtrar por moderación'],
    ['All moderation options','Todas as opções de moderação','Todas las opciones de moderación'],
    ['Low moderation available','Moderação baixa disponível','Moderación baja disponible'],
    ['Low moderation','Moderação baixa','Moderación baja'],
    ['Standard or low moderation','Moderação padrão ou baixa','Moderación estándar o baja'],
    ['Standard','Padrão','Estándar'],
    ['1 matching modes','1 modo encontrado','1 modo encontrado'],
    [/^(\d+) matching modes$/,'$1 modos encontrados','$1 modos encontrados'],
    ['Only modes that support multiple references are listed. Use Playground for the full catalog. Provider rules apply.','Só aparecem modos que aceitam várias referências. Veja o catálogo completo no Playground. Valem as regras do provedor.','Solo se muestran modos que admiten varias referencias. Consulta el catálogo completo en Playground. Se aplican las normas del proveedor.'],
    [/^(\d+) images max · Spicy$/,'Até $1 imagens · Spicy','Hasta $1 imágenes · Spicy'],
    [/^(\d+) images max · Standard$/,'Até $1 imagens · Padrão','Hasta $1 imágenes · Estándar'],
    [/^(\d+) images max · Standard or low moderation$/,'Até $1 imagens · Moderação padrão ou baixa','Hasta $1 imágenes · Moderación estándar o baja'],
    ['Choose another media type.','Escolha outro tipo de mídia.','Elige otro tipo de archivo.'],

    // Prompt preview, batch choices and draft navigation.
    ['View prompt','Ver prompt','Ver prompt'],
    ['Add a source video','Adicione um vídeo de origem','Añade un vídeo de origen'],
    ['Add a source photo','Adicione uma foto de origem','Añade una foto de origen'],
    ['1 video','1 vídeo','1 vídeo'],
    ['1 photo','1 foto','1 foto'],
    [/^(\d+) videos$/,'$1 vídeos','$1 vídeos'],
    [/^(\d+) photos$/,'$1 fotos','$1 fotos'],
    [/^Review (\d+) drafts$/,'Revisar $1 rascunhos','Revisar $1 borradores'],
    ['Open in Playground','Abrir no Playground','Abrir en Playground'],
    ['Review your takes','Revise suas versões','Revisa tus versiones'],
    ['Prompt preview','Prévia do prompt','Vista previa del prompt'],
    ['Preview draft','Ver prévia do rascunho','Vista previa del borrador'],
    ['Copy JSON','Copiar JSON','Copiar JSON'],
    ['Copied','Copiado','Copiado'],
    ['Attach a source first','Anexe um arquivo de origem primeiro','Adjunta primero un archivo de origen'],
    [/^([\d.,\s]+) characters · (.+)$/,'$1 caracteres · $2','$1 caracteres · $2'],
    ['Select the prompt to copy it manually.','Selecione o prompt e copie-o manualmente.','Selecciona el prompt para copiarlo manualmente.'],
    ['Check the combined cost before confirming, or open each draft separately.','Confira o custo total antes de confirmar ou abra cada rascunho separadamente.','Comprueba el coste total antes de confirmar o abre cada borrador por separado.'],
    ['Review each draft in Playground with Next draft.','Use “Próximo rascunho” no Playground para revisar cada versão.','Usa “Siguiente borrador” en Playground para revisar cada versión.'],
    [/^Open (\d+) drafts$/,'Abrir $1 rascunhos','Abrir $1 borradores'],
    ['Review batch cost','Revisar custo do lote','Revisar coste del lote'],
    ['Choose a reference and a model first.','Escolha primeiro uma referência e um modelo.','Elige primero una referencia y un modelo.'],
    ['Saving 1 local draft…','Salvando 1 rascunho local…','Guardando 1 borrador local…'],
    [/^Saving (\d+) local drafts…$/,'Salvando $1 rascunhos locais…','Guardando $1 borradores locales…'],
    ['Could not open these drafts.','Não foi possível abrir estes rascunhos.','No se pudieron abrir estos borradores.'],
    ['Draft ready. Review the settings before generating.','Rascunho pronto. Confira os ajustes antes de gerar.','Borrador listo. Revisa los ajustes antes de generar.'],
    [/^(\d+) drafts saved\. Use Next draft to move through them\.$/,'$1 rascunhos salvos. Use “Próximo rascunho” para avançar.','$1 borradores guardados. Usa “Siguiente borrador” para avanzar.'],

    // The help dialog uses independent text nodes for headings and paragraphs.
    ['How Character Lab works','Como usar a aba Personagens','Cómo usar la pestaña Personajes'],
    ['1. Add sources','1. Adicione os arquivos de origem','1. Añade los archivos de origen'],
    ['Drop clips or photos together. Takes per source creates different drafts from each file. Three clips with two takes each make six drafts. New files stay here until you clear them or reload the tab.',
      'Arraste vários vídeos ou várias fotos de uma vez. Em “Versões por arquivo”, escolha quantos rascunhos criar para cada original. Três vídeos com duas versões cada geram seis rascunhos. Os arquivos ficam aqui até você removê-los ou recarregar a aba.',
      'Arrastra varios vídeos o varias fotos a la vez. En “Versiones por archivo”, elige cuántos borradores crear por cada original. Tres vídeos con dos versiones cada uno generan seis borradores. Los archivos permanecen aquí hasta que los quites o recargues la pestaña.'],
    ['2. Choose a character','2. Escolha um personagem','2. Elige un personaje'],
    ['Edit the character to assign Face, Body or Both to each card. Those cards alone guide features, proportions and markings. The source guides framing and performance. Choosing Original person keeps the performer in the source.',
      'Edite o personagem para definir cada referência como Rosto, Corpo ou Ambos. Só essas imagens orientam os traços, as proporções e as marcas na pele. O arquivo de origem orienta o enquadramento e a atuação. Para manter a pessoa do arquivo de origem, escolha “Pessoa original”.',
      'Edita el personaje y asigna Rostro, Cuerpo o Ambos a cada referencia. Solo esas imágenes definen los rasgos, las proporciones y las marcas en la piel. El archivo de origen guía el encuadre y la actuación. Para conservar a la persona del archivo de origen, elige “Persona original”.'],
    ['3. Choose what changes','3. Escolha o que mudar','3. Elige qué cambiar'],
    [/^Pick an outfit and a background, describe them in words, or keep the originals\. Rotate cycles through saved scenes starting at your selection\. Turn it off to reuse one location\. Every video option asks for a new take\. Close(?: match)? changes the least, Freer the most\.$/,
      'Escolha uma roupa e um cenário, descreva-os em palavras ou mantenha os originais. A opção “Alternar” percorre os cenários salvos a partir do selecionado. Desative-a para usar o mesmo local em todas as versões. Todas as opções de vídeo pedem uma nova tomada. “Fiel” muda menos e “Mais livre” muda mais.',
      'Elige un vestuario y un fondo, descríbelos con palabras o conserva los originales. La opción “Alternar” recorre los fondos guardados empezando por el que elijas. Desactívala para reutilizar el mismo lugar. Todas las opciones de vídeo piden una nueva toma. “Fiel” cambia menos y “Más libre” cambia más.'],
    ['4. Review and generate','4. Revise e gere','4. Revisa y genera'],
    ['Browse filters models by provider and available moderation options. The Lab lists modes that accept the source and multiple images. Playground has the full catalog. Model limits and results vary, so check identity and markings in each output.',
      'Em “Explorar”, filtre os modelos por provedor e opções de moderação. A aba Personagens mostra modos que aceitam o original e várias imagens. Veja o catálogo completo no Playground. Os limites e resultados variam conforme o modelo. Confira a identidade e as marcas na pele em cada resultado.',
      'En “Explorar”, filtra los modelos por proveedor y opciones de moderación. La pestaña Personajes muestra modos que admiten el original y varias imágenes. Consulta el catálogo completo en Playground. Los límites y resultados varían según el modelo. Comprueba la identidad y las marcas en la piel en cada resultado.'],
    ['View prompt shows the reference order. Opening drafts is free. With APIPod and GenGen, Review batch cost lets you confirm multiple requests together. Other providers use individual drafts. Only confirmation uploads your references for generation. Keep this tab open while submitting.',
      '“Ver prompt” mostra a ordem das referências. Abrir rascunhos é grátis. Com APIPod e GenGen, use “Revisar custo do lote” para confirmar vários pedidos juntos. Os outros provedores usam rascunhos individuais. As referências só são enviadas para geração após sua confirmação. Mantenha esta aba aberta durante o envio.',
      '“Ver prompt” muestra el orden de las referencias. Abrir borradores es gratis. Con APIPod y GenGen, usa “Revisar coste del lote” para confirmar varias solicitudes a la vez. Los demás proveedores usan borradores individuales. Las referencias solo se envían para generar después de tu confirmación. Mantén esta pestaña abierta durante el envío.'],
    ['Profiles and galleries are saved in this browser on this PC. Removing entries here leaves original files intact. Camera Room delivery requires separate approval for each result.',
      'Os perfis e as galerias ficam salvos neste navegador, neste computador. Remover itens aqui mantém os arquivos originais intactos. É preciso aprovar cada envio ao Camera Room separadamente.',
      'Los perfiles y las galerías se guardan en este navegador y en este equipo. Si quitas elementos aquí, los archivos originales se conservan. Debes aprobar por separado cada envío a Camera Room.'],
  ];
  // Only translate the mode part of the catalog label. The model and any
  // disambiguating route ID remain searchable under the provider's names.
  for(const [mode,pt,es] of [
    ['Image edit','Edição de imagem','Edición de imagen'],
    ['Create or edit image','Criar ou editar imagem','Crear o editar imagen'],
    ['Edit a video','Editar vídeo','Editar vídeo'],
    ['Edit video','Editar vídeo','Editar vídeo'],
    ['Reference materials','Materiais de referência','Materiales de referencia'],
    ['Multimodal reference','Referência multimodal','Referencia multimodal'],
    ['Multimodal references','Referências multimodais','Referencias multimodales'],
    ['Motion transfer','Transferência de movimento','Transferencia de movimiento'],
    ['Omni video','Vídeo Omni','Vídeo Omni']
  ])entries.push([new RegExp('^(.+ · .+ · )'+mode+'( · .+)?$'),'$1'+pt+'$2','$1'+es+'$2']);
  for(const [extra,pt,es] of [
    ['','',''],
    [' including source',', incluindo o original',', incluido el original'],
    [' · (1–15|2–45)s clips',' · Vídeos de $2 s',' · Vídeos de $2 s']
  ]){
    const index=extra.includes('clips')?'$3':'$2';
    const start='^(\\d+) images max'+extra+' · ';
    entries.push(
      [new RegExp(start+'1 compatible modes$'),'Até $1 imagens'+pt+' · 1 modo compatível','Hasta $1 imágenes'+es+' · 1 modo compatible'],
      [new RegExp(start+'(\\d+) compatible modes$'),'Até $1 imagens'+pt+' · '+index+' modos compatíveis','Hasta $1 imágenes'+es+' · '+index+' modos compatibles']
    )
  }

  // These three summary fields can contain arbitrary saved names. Match
  // reserved choices first, preserving the other fields byte for byte.
  const original=['Original person','Pessoa original','Persona original'];
  const outfits=[['Original outfit','Roupa original','Vestuario original'],['Custom outfit','Roupa personalizada','Vestuario personalizado']];
  const scenes=[['Original scene','Cenário original','Fondo original'],['Custom scene','Cenário personalizado','Fondo personalizado']];
  for(const scene of scenes)entries.push([new RegExp('^(\\d+ · .+ · )'+scene[0]+'$'),'$1'+scene[1],'$1'+scene[2]]);
  for(const who of [original,null])for(const outfit of [...outfits,null])for(const scene of [...scenes,null]){
    if(!who&&!outfit&&!scene)continue;
    const fields=[who,outfit,scene],separator='\\s+·\\s+';
    const pattern=new RegExp('^'+fields.map(v=>v?v[0]:'(.+?)').join(separator)+'$');
    const render=i=>{let n=0;return fields.map(v=>v?v[i]:'$'+(++n)).join(' · ')};
    entries.push([pattern,render(1),render(2)])
  }
  entries.push(...outfits,...scenes);

  // Batch review, pricing and progress.
  entries.push(
    ['Review batch','Revisar lote','Revisar lote'],
    ['Expand a draft to check its files and prompt.','Expanda um rascunho para conferir os arquivos e o prompt.','Despliega un borrador para revisar los archivos y el prompt.'],
    [/^((?:.+ · )?)Auto duration$/,'$1Duração automática','$1Duración automática'],
    [/^(\d+\. .+ · )Hold (\$[\d,.]+)$/,'$1Reserva $2','$1Retención $2'],
    [/^(\d+\. .+ · )Up to (\$[\d,.]+)$/,'$1Até $2','$1Hasta $2'],
    [/^Temporary hold (\$[\d,.]+)$/,'Reserva temporária de $1','Retención temporal de $1'],
    ['Low moderation requested. Provider rules still apply.','Moderação baixa solicitada. As regras do provedor continuam valendo.','Se solicitó moderación baja. Siguen vigentes las normas del proveedor.'],
    ['Cancel','Cancelar','Cancelar'],
    ['Close','Fechar','Cerrar'],
    [/^Confirm & generate (\d+)$/,'Confirmar e gerar $1','Confirmar y generar $1'],
    [/^Checking (\d+) drafts…$/,'Verificando $1 rascunhos…','Comprobando $1 borradores…'],
    [/^Checking draft (\d+) of (\d+)…$/,'Verificando rascunho $1 de $2…','Comprobando el borrador $1 de $2…'],
    ['Sending batch','Enviando lote','Enviando lote'],
    ['Keep this tab open. Stopping cannot cancel a request already sent.','Mantenha esta aba aberta. Parar o lote não cancela pedidos já enviados.','Mantén esta pestaña abierta. Detener el lote no cancela las solicitudes ya enviadas.'],
    ['Stop batch','Parar lote','Detener lote'],
    ['Stopping after the current request…','Parando após o pedido atual…','Deteniendo el lote tras la solicitud actual…'],
    [/^Rechecking (\d+) of (\d+) · (.+)$/,'Conferindo novamente $1 de $2 · $3','Volviendo a comprobar $1 de $2 · $3'],
    [/^Uploading files for (\d+) of (\d+) · (.+)$/,'Enviando arquivos do pedido $1 de $2 · $3','Subiendo archivos de la solicitud $1 de $2 · $3'],
    [/^Submitting (\d+) of (\d+) · (.+)$/,'Enviando pedido $1 de $2 · $3','Enviando solicitud $1 de $2 · $3'],
    ['Batch submitted','Lote enviado','Lote enviado'],
    ['Batch stopped','Lote interrompido','Lote detenido'],
    [/^(\d+) of (\d+) requests accepted\. Check History for results\.$/,'Pedidos aceitos — $1 de $2. Veja os resultados no Histórico.','Solicitudes aceptadas — $1 de $2. Consulta los resultados en el Historial.'],
    ['Open History','Abrir histórico','Abrir historial'],
    [/^Connect (.+) in Playground, then review the batch again\.$/,'Conecte $1 no Playground e revise o lote novamente.','Conecta $1 en Playground y vuelve a revisar el lote.'],
    [/^Check the local files in (.+)\. Batch inputs need an image or video up to 200 MB per reference\.$/,'Confira os arquivos locais de $1. Cada referência do lote deve ser uma imagem ou vídeo de até 200 MB.','Comprueba los archivos locales de $1. Cada referencia del lote debe ser una imagen o un vídeo de hasta 200 MB.'],
    [/^(.+ · )?A response arrived but History could not save it\. Check (.+) before retrying\. Task (.+)\.$/,'$1A resposta chegou, mas o Histórico não conseguiu salvá-la. Confira $2 antes de tentar de novo. Tarefa $3.','$1Se recibió una respuesta, pero el Historial no pudo guardarla. Consulta $2 antes de volver a intentarlo. Tarea $3.'],
    [/^(.+ · )?Submission status unknown\. Check (.+?) history before retrying\. No valid provider receipt was returned\.$/,'$1Status de envio desconhecido. Consulte o histórico de $2 antes de tentar novamente. O provedor não retornou uma confirmação válida.','$1Estado del envío desconocido. Consulta el historial de $2 antes de volver a intentarlo. El proveedor no devolvió una confirmación válida.'],
    [/^(.+ · )?Submission status unknown\. Check (.+?) history before retrying\.(.*)$/,'$1Status de envio desconhecido. Consulte o histórico de $2 antes de tentar novamente.$3','$1Estado del envío desconocido. Consulta el historial de $2 antes de volver a intentarlo.$3']
  );
  for(const [key,pt,es] of [['Estimated','Estimativa','Estimación'],['Up to','Até','Hasta']]){
    for(const credits of [false,true])for(const hold of [false,true]){
      const price='(\\$[\\d,.]+)',creditPart=credits?' · ([\\d,.]+) credits':'';
      const tail=hold?' \\+ Temporary hold '+price:'',amount=credits?'$3':'$2';
      const pattern=new RegExp('^'+key+' '+price+creditPart+tail+'$');
      entries.push([pattern,pt+' $1'+(credits?' · $2 créditos':'')+(hold?' + reserva temporária de '+amount:''),
        es+' $1'+(credits?' · $2 créditos':'')+(hold?' + retención temporal de '+amount:'')])
    }
  }
  for(const shared of [true,false])for(const external of [true,false]){
    const expected=(shared?'Shared references upload once per batch\\. ':'')+
      (external?'Anyone with their links can access them for 24 hours\\. ':'');
    const warning=new RegExp('^(\\d+) paid requests\\. (\\d+) files? will upload to (.+?)\\. '+expected+
      'Final charges may vary\\. Stopping skips unsent requests\\.$');
    entries.push([warning,
      '$1 pedidos pagos. Arquivos a enviar para $3 — $2. '+
      (shared?'Cada referência compartilhada é enviada uma vez por lote. ':'')+
      (external?'Qualquer pessoa com os links pode acessar os arquivos por 24 horas. ':'')+
      'O valor final pode variar. Se você parar o lote, os pedidos pendentes não serão enviados.',
      '$1 solicitudes de pago. Archivos que se subirán a $3 — $2. '+
      (shared?'Cada referencia compartida se sube una vez por lote. ':'')+
      (external?'Cualquiera que tenga los enlaces podrá acceder a los archivos durante 24 horas. ':'')+
      'El coste final puede variar. Si detienes el lote, se omitirán las solicitudes pendientes.'])
  }
  // Validation messages appear either alone or after the draft/file name.
  // Keep that prefix intact, including punctuation in the original filename.
  const errors=[
    ['Choose a source file.','Escolha um arquivo de origem.','Elige un archivo de origen.'],
    ['Add a description or choose a gallery option for custom outfit.','Descreva a roupa ou escolha uma opção da galeria.','Describe el vestuario o elige una opción de la galería.'],
    ['Add a description or choose a gallery option for custom scene.','Descreva o cenário ou escolha uma opção da galeria.','Describe el fondo o elige una opción de la galería.'],
    ['Select an identity reference.','Selecione uma referência de identidade.','Selecciona una referencia de identidad.'],
    ['Edit the character to include a face and a body reference, or a combined card.','Edite o personagem e inclua uma referência de rosto e outra de corpo ou uma imagem que mostre ambos.','Edita el personaje e incluye una referencia de rostro y otra de cuerpo, o una imagen que muestre ambos.'],
    ['Choose a nonempty video file.','Escolha um arquivo de vídeo que não esteja vazio.','Elige un archivo de vídeo que no esté vacío.'],
    ['Choose a nonempty image file.','Escolha um arquivo de imagem que não esteja vazio.','Elige un archivo de imagen que no esté vacío.'],
    ['Use an MP4 or MOV video.','Use um vídeo MP4 ou MOV.','Usa un vídeo MP4 o MOV.'],
    ['Use a PNG, JPEG or WebP image.','Use uma imagem PNG, JPEG ou WebP.','Usa una imagen PNG, JPEG o WebP.'],
    ['Could not read the video length. Try another clip.','Não foi possível ler a duração do vídeo. Tente outro.','No se pudo leer la duración del vídeo. Prueba con otro.'],
    ['Use a 1–15 second clip for this model or choose a different model.','Use um vídeo de 1 a 15 segundos ou escolha outro modelo.','Usa un vídeo de 1 a 15 segundos o elige otro modelo.'],
    ['Use a 2–45 second clip for HappyWan.','Use um vídeo de 2 a 45 segundos no HappyWan.','Usa un vídeo de 2 a 45 segundos en HappyWan.'],
    ['Choose a source image or video.','Escolha uma imagem ou vídeo de origem.','Elige una imagen o un vídeo de origen.'],
    ['Choose a compatible model for this source.','Escolha um modelo compatível com o arquivo de origem.','Elige un modelo compatible con el archivo de origen.'],
    ['This model is no longer available for these files. Choose another model.','Este modelo não está mais disponível para estes arquivos. Escolha outro.','Este modelo ya no está disponible para estos archivos. Elige otro.'],
    ['Check the selected reference images.','Confira as imagens de referência selecionadas.','Comprueba las imágenes de referencia seleccionadas.'],
    ['Add at least 1 reference image for this model.','Adicione pelo menos uma imagem de referência para este modelo.','Añade al menos una imagen de referencia para este modelo.'],
    ['Use up to 128 MB of local files per edit.','Use até 128 MB de arquivos locais por edição.','Usa hasta 128 MB de archivos locales por edición.'],
    ['Enter a prompt for this draft.','Digite um prompt para este rascunho.','Escribe un prompt para este borrador.'],
    ['Shorten the prompt by 1 characters for this model.','Reduza o prompt em 1 caractere para este modelo.','Acorta el prompt en 1 carácter para este modelo.'],
    ['Review this draft in Playground.','Revise este rascunho no Playground.','Revisa este borrador en Playground.'],
    ['For this provider or output count, review drafts individually in Playground.','Para este provedor ou quantidade de resultados, revise os rascunhos um por vez no Playground.','Para este proveedor o cantidad de resultados, revisa los borradores uno a uno en Playground.'],
    ['Choose one provider, model and mode for the whole batch.','Escolha um único provedor, modelo e modo para todo o lote.','Elige un solo proveedor, modelo y modo para todo el lote.'],
    ['Could not verify the reference order.','Não foi possível verificar a ordem das referências.','No se pudo verificar el orden de las referencias.'],
    ['A current price is required. Review individual drafts in Playground.','É preciso ter um preço atualizado. Revise os rascunhos individualmente no Playground.','Se necesita un precio actualizado. Revisa los borradores individualmente en Playground.'],
    ['The estimate or reference order changed. Review the batch again.','A estimativa ou a ordem das referências mudou. Revise o lote novamente.','Cambió la estimación o el orden de las referencias. Vuelve a revisar el lote.'],
    ['No valid provider receipt was returned.','O provedor não retornou uma confirmação válida.','El proveedor no devolvió una confirmación válida.'],
    ['The provider reported a failed request.','O provedor informou que o pedido falhou.','El proveedor indicó que la solicitud falló.'],
    ['Wait for the active submission to finish.','Aguarde o envio atual terminar.','Espera a que termine el envío actual.'],
    ['Check the provider and model in Playground before generating.','Confira o provedor e o modelo no Playground antes de gerar.','Comprueba el proveedor y el modelo en Playground antes de generar.'],
    ['Check the provider in Playground before generating.','Confira o provedor no Playground antes de gerar.','Comprueba el proveedor en Playground antes de generar.'],
    ['The batch was stopped.','O lote foi interrompido.','Se detuvo el lote.'],
    ['The connected account changed. Review the batch again.','A conta conectada mudou. Revise o lote novamente.','La cuenta conectada cambió. Vuelve a revisar el lote.'],
    ['The active session changed. Review the batch again.','A sessão ativa mudou. Revise o lote novamente.','La sesión activa cambió. Vuelve a revisar el lote.'],
    ['The provider did not return a usable upload link.','O provedor não retornou um link válido para o arquivo enviado.','El proveedor no devolvió un enlace válido para el archivo enviado.'],
    ['Check provider history before retrying.','Confira o histórico do provedor antes de tentar novamente.','Consulta el historial del proveedor antes de volver a intentarlo.'],
    ['Wait for the current submission to finish.','Aguarde o envio atual terminar.','Espera a que termine el envío actual.'],
    ['Resolve the draft save warning in the playground first.','Resolva primeiro o aviso de salvamento do rascunho no Playground.','Resuelve primero el aviso de guardado del borrador en Playground.'],
    ['Wait for the current draft to finish loading or saving, then try again.','Aguarde o carregamento ou o salvamento do rascunho atual e tente de novo.','Espera a que termine de cargarse o guardarse el borrador actual y vuelve a intentarlo.'],
    ['The drafts were saved. Reload the playground to reopen them.','Os rascunhos foram salvos. Recarregue o Playground para reabri-los.','Se guardaron los borradores. Vuelve a cargar Playground para abrirlos de nuevo.'],
    ['Browser storage is full. Free up space or try fewer videos.','O armazenamento do navegador está cheio. Libere espaço ou tente com menos vídeos.','El almacenamiento del navegador está lleno. Libera espacio o prueba con menos vídeos.'],
    ['A draft could not be stored. Check the reference files and try again.','Não foi possível salvar um rascunho. Confira os arquivos de referência e tente de novo.','No se pudo guardar un borrador. Comprueba los archivos de referencia y vuelve a intentarlo.'],
    ['This draft changed in another tab. Resolve the draft warning in the playground first.','Este rascunho mudou em outra aba. Resolva primeiro o aviso no Playground.','Este borrador cambió en otra pestaña. Resuelve primero el aviso en Playground.'],
    ['Could not update local drafts. Check browser storage, then try again.','Não foi possível atualizar os rascunhos locais. Confira o armazenamento do navegador e tente novamente.','No se pudieron actualizar los borradores locales. Comprueba el almacenamiento del navegador y vuelve a intentarlo.']
  ];
  for(const [en,pt,es] of errors){
    const fixed=en.replace(/[.*+?^\${}()|[\]\\]/g,'\\$&');
    entries.push([en,pt,es],[new RegExp('^(.+ · )'+fixed+'$'),'$1'+pt,'$1'+es])
  }
  entries.push(
    [/^(.+) exceeds the ([\d.]+) MB image limit\.$/,'$1 ultrapassa o limite de $2 MB por imagem.','$1 supera el límite de $2 MB por imagen.'],
    [/^(.+) exceeds the ([\d.]+) MB video limit\.$/,'$1 ultrapassa o limite de $2 MB por vídeo.','$1 supera el límite de $2 MB por vídeo.'],
    [/^(.+ · )?Add at least (\d+) reference images for this model\.$/,'$1Adicione pelo menos $2 imagens de referência para este modelo.','$1Añade al menos $2 imágenes de referencia para este modelo.'],
    [/^(.+ · )?This model accepts up to (\d+) images including the source\. Remove some references or choose another model\.$/,'$1Este modelo aceita até $2 imagens, incluindo a original. Remova algumas referências ou escolha outro modelo.','$1Este modelo admite hasta $2 imágenes, incluida la original. Quita algunas referencias o elige otro modelo.'],
    [/^(.+ · )?This model accepts up to (\d+) images\. Remove some references or choose another model\.$/,'$1Este modelo aceita até $2 imagens. Remova algumas referências ou escolha outro modelo.','$1Este modelo admite hasta $2 imágenes. Quita algunas referencias o elige otro modelo.'],
    [/^(.+ · )?Shorten the prompt by (\d+) characters for this model\.$/,'$1Reduza o prompt em $2 caracteres para este modelo.','$1Acorta el prompt en $2 caracteres para este modelo.']
  );
  CharacterI18n.add(entries);
})();
