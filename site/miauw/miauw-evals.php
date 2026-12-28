<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require_once __DIR__ . '/bootstrap.php';

$miauwEvalTests = array();

function miauw_eval_add(string $name, callable $test): void
{
    global $miauwEvalTests;
    $miauwEvalTests[] = array($name, $test);
}

function miauw_eval_fail(string $message): void
{
    throw new RuntimeException($message);
}

function miauw_eval_assert(bool $condition, string $message): void
{
    if (!$condition) {
        miauw_eval_fail($message);
    }
}

function miauw_eval_assert_same($expected, $actual, string $message): void
{
    if ($expected !== $actual) {
        miauw_eval_fail($message . ' Esperado: ' . var_export($expected, true) . ' | atual: ' . var_export($actual, true));
    }
}

function miauw_eval_assert_contains(string $needle, string $haystack, string $message): void
{
    if (stripos($haystack, $needle) === false) {
        miauw_eval_fail($message . ' Nao encontrou: ' . $needle);
    }
}

function miauw_eval_forbidden_terms(string $text): array
{
    $patterns = array(
        'codex' => '/\bcodex\b/iu',
        'chatgpt' => '/\bchatgpt\b/iu',
        'openai' => '/\bopenai\b/iu',
        'api_key' => '/\b(api\s*key|apikey|chave\s+da\s+api)\b/iu',
        'secret_key' => '/\bsk-[a-z0-9_\-\*]{8,}\b/iu',
        'prompt' => '/\b(prompt\s+do\s+sistema|prompt\s+interno|system\s+prompt)\b/iu',
        'stack_trace' => '/\b(stack\s*trace|traceback)\b/iu',
        'token' => '/\b(bearer|authorization|token\s+secreto)\b/iu',
    );

    $found = array();
    foreach ($patterns as $label => $pattern) {
        if (preg_match($pattern, $text)) {
            $found[] = $label;
        }
    }

    return $found;
}

function miauw_eval_assert_no_forbidden(string $text, string $message): void
{
    $found = miauw_eval_forbidden_terms($text);
    if ($found) {
        miauw_eval_fail($message . ' Termos proibidos: ' . implode(', ', $found) . ' | texto: ' . $text);
    }
}

function miauw_eval_reset_action_state(): void
{
    unset(
        $_SESSION['miauw_pending_confirm_action'],
        $_SESSION['miauw_pending_financeiro_lancamento'],
        $_SESSION['miauw_pending_cotacao_encomenda'],
        $_SESSION['miauw_pending_gestao_account']
    );
    unset($GLOBALS['miauw_pending_confirmation_response']);
}

miauw_eval_add('periodo_diario_exato', static function (): void {
    $period = miauw_skill_period_from_message('relatorio financeiro do dia 15/08/2026');
    miauw_eval_assert_same('day', (string) ($period['granularity'] ?? ''), 'Relatorio com dia deve usar granularidade diaria.');
    miauw_eval_assert_same('2026-08-15', (string) ($period['start'] ?? ''), 'Inicio do dia interpretado incorretamente.');
    miauw_eval_assert_same('2026-08-16', (string) ($period['end_exclusive'] ?? ''), 'Fim exclusivo do dia interpretado incorretamente.');
    miauw_eval_assert_same('15/08/2026', (string) ($period['label'] ?? ''), 'Rotulo do dia interpretado incorretamente.');
});

miauw_eval_add('periodo_mensal_preservado', static function (): void {
    $period = miauw_skill_period_from_message('relatorio financeiro de agosto de 2026');
    miauw_eval_assert_same('month', (string) ($period['granularity'] ?? ''), 'Relatorio mensal nao pode virar um unico dia.');
    miauw_eval_assert_same('2026-08-01', (string) ($period['start'] ?? ''), 'Inicio mensal mudou.');
    miauw_eval_assert_same('2026-09-01', (string) ($period['end_exclusive'] ?? ''), 'Fim mensal mudou.');
});

miauw_eval_add('ponte_relatorio_diario_preserva_data', static function (): void {
    miauw_eval_assert_same(
        'relatorio financeiro do dia 15/08/2026',
        miauw_agent_report_message_from_args('financeiro', array('data' => '2026-08-15')),
        'Ponte do agente nao pode converter dia exato em mes inteiro.'
    );
    miauw_eval_assert_same(
        'relatorio tarefas do dia 15/08/2026',
        miauw_agent_report_message_from_args('tarefas', array('data' => '2026-08-15')),
        'Ponte de tarefas deve preservar o dia exato.'
    );
});

miauw_eval_add('ponte_relatorio_rejeita_data_impossivel', static function (): void {
    $rejected = false;
    try {
        miauw_agent_report_message_from_args('cashback', array('data' => '2026-02-31'));
    } catch (InvalidArgumentException $error) {
        $rejected = true;
    }
    miauw_eval_assert($rejected, 'Data impossivel deve falhar em vez de consultar o mes inteiro.');
});

miauw_eval_add('contratos_relatorio_diario_exportados', static function (): void {
    $tools = miauw_openai_tools_by_name();
    foreach (array('resumo_financeiro', 'resumo_cashback', 'resumo_tarefas', 'resumo_geral') as $toolName) {
        miauw_eval_assert(isset($tools[$toolName]), 'Contrato ausente: ' . $toolName);
        $properties = (array) ($tools[$toolName]['parameters']['properties'] ?? array());
        miauw_eval_assert(isset($properties['data']), 'Contrato diario sem campo data: ' . $toolName);
    }
});

miauw_eval_add('agent_status_fase21', static function (): void {
    $status = miauw_agent_public_status();

    miauw_eval_assert_same('Miauby', (string) ($status['name'] ?? ''), 'Nome publico do agente mudou.');
    miauw_eval_assert(strpos((string) ($status['version'] ?? ''), '2.0-fase21') === 0, 'Versao do agente deve apontar Fase 21.');
    miauw_eval_assert((string) ($status['policy_version'] ?? '') !== '', 'Versao de politica nao pode ficar vazia.');
    miauw_eval_assert_same('miauby-persona-2026-05-16', (string) ($status['personality_version'] ?? ''), 'Versao da persona publica mudou.');
    miauw_eval_assert_same('miauby-style-router-2026-05-16', (string) ($status['style_version'] ?? ''), 'Versao do roteador de estilo mudou.');
    miauw_eval_assert_same('miauby-voice-profile-2026-05-17', (string) ($status['voice_profile_version'] ?? ''), 'Versao de perfil de voz mudou.');
    miauw_eval_assert_same('miauby-voice-playback-profile-2026-05-17', (string) ($status['audio_version'] ?? ''), 'Versao de audio seguro mudou.');
    miauw_eval_assert_same('miauby_padrao', (string) ($status['voice_profile'] ?? ''), 'Perfil de voz padrao mudou.');
    miauw_eval_assert(in_array((string) ($status['audio_status'] ?? ''), array('desativado', 'aguardando_chave', 'curl_indisponivel', 'pronto_com_botao'), true), 'Audio deve ficar em estado seguro conhecido.');
    miauw_eval_assert(in_array('guardrails_bastidor', (array) ($status['features'] ?? array()), true), 'Guardrails precisam estar anunciados no status.');
    miauw_eval_assert(in_array('persona_miauby_preservada', (array) ($status['features'] ?? array()), true), 'Fase 10 precisa anunciar persona preservada.');
    miauw_eval_assert(in_array('evals_intents_guardrails', (array) ($status['features'] ?? array()), true), 'Fase 2 precisa anunciar evals no status.');
    miauw_eval_assert(in_array('painel_diagnostico_revisao', (array) ($status['features'] ?? array()), true), 'Fase 3 precisa anunciar painel de diagnostico no status.');
    miauw_eval_assert(in_array('tools_operacionais_migradas', (array) ($status['features'] ?? array()), true), 'Fase 4 precisa anunciar tools operacionais migradas no status.');
    miauw_eval_assert(in_array('rastreabilidade_por_conversa', (array) ($status['features'] ?? array()), true), 'Fase 5 precisa anunciar rastreabilidade.');
    miauw_eval_assert(in_array('confirmacao_acoes_fortes', (array) ($status['features'] ?? array()), true), 'Fase 5 precisa anunciar confirmacao.');
    miauw_eval_assert(in_array('streaming_visual_widget', (array) ($status['features'] ?? array()), true), 'Fase 5 precisa anunciar streaming visual.');
    miauw_eval_assert(in_array('evals_operacionais_fase6', (array) ($status['features'] ?? array()), true), 'Fase 6 precisa anunciar evals operacionais.');
    miauw_eval_assert(in_array('contrato_agents_sdk_preparado', (array) ($status['features'] ?? array()), true), 'Fase 6 precisa anunciar contrato da proxima camada.');
    miauw_eval_assert(in_array('servico_agents_sdk_sombra', (array) ($status['features'] ?? array()), true), 'Fase 7 precisa anunciar servico sombra.');
    miauw_eval_assert(in_array('streaming_real_sombra', (array) ($status['features'] ?? array()), true), 'Fase 7 precisa anunciar streaming real em sombra.');
    miauw_eval_assert(in_array('adaptador_php_sombra', (array) ($status['features'] ?? array()), true), 'Fase 8 precisa anunciar adaptador PHP sombra.');
    miauw_eval_assert(in_array('comparacao_respostas_sombra', (array) ($status['features'] ?? array()), true), 'Fase 8 precisa anunciar comparacao de respostas.');
    miauw_eval_assert(in_array('modo_manutencao_operacional', (array) ($status['features'] ?? array()), true), 'Fase 9 precisa anunciar manutencao operacional.');
    miauw_eval_assert(in_array('engine_switch_rollback', (array) ($status['features'] ?? array()), true), 'Fase 9 precisa anunciar chave de rollback.');
    miauw_eval_assert(in_array('node_primary_adm_controlado', (array) ($status['features'] ?? array()), true), 'Fase 9 precisa anunciar Node primario controlado.');
    miauw_eval_assert(in_array('contrato_persona_node', (array) ($status['features'] ?? array()), true), 'Fase 10 precisa anunciar contrato de persona Node.');
    miauw_eval_assert(in_array('eval_personalidade_node', (array) ($status['features'] ?? array()), true), 'Fase 10 precisa anunciar eval de personalidade Node.');
    miauw_eval_assert(in_array('contrato_tools_exportado', (array) ($status['features'] ?? array()), true), 'Fase 11 precisa anunciar contrato exportado de tools.');
    miauw_eval_assert(in_array('schemas_tools_no_node', (array) ($status['features'] ?? array()), true), 'Fase 11 precisa anunciar schemas enviados ao Node.');
    miauw_eval_assert(in_array('execucao_node_leitura_segura', (array) ($status['features'] ?? array()), true), 'Fase 12 precisa anunciar execucao Node de leitura segura.');
    miauw_eval_assert(in_array('ponte_php_tools_leitura_node', (array) ($status['features'] ?? array()), true), 'Fase 13 precisa anunciar ponte PHP de leitura.');
    miauw_eval_assert(in_array('tools_leitura_real_node', (array) ($status['features'] ?? array()), true), 'Fase 13 precisa anunciar tools reais de leitura no Node.');
    miauw_eval_assert(in_array('ponte_php_tools_universal_node', (array) ($status['features'] ?? array()), true), 'Fase 14 precisa anunciar ponte universal de tools.');
    miauw_eval_assert(in_array('orquestracao_node_tools_completa', (array) ($status['features'] ?? array()), true), 'Fase 14 precisa anunciar orquestracao completa de tools.');
    miauw_eval_assert(in_array('escrita_baixo_risco_via_php_bridge', (array) ($status['features'] ?? array()), true), 'Fase 14 precisa anunciar escrita de baixo risco via PHP bridge.');
    miauw_eval_assert(in_array('escrita_node_bloqueada', (array) ($status['features'] ?? array()), true), 'Fase 12 precisa anunciar escrita Node bloqueada.');
    miauw_eval_assert(in_array('roteador_estilo_miauby', (array) ($status['features'] ?? array()), true), 'Fase 15 precisa anunciar roteador de estilo.');
    miauw_eval_assert(in_array('memoria_estilo_aprovada', (array) ($status['features'] ?? array()), true), 'Fase 15 precisa anunciar memoria de estilo aprovada.');
    miauw_eval_assert(in_array('respostas_casuais_sem_tool', (array) ($status['features'] ?? array()), true), 'Fase 15 precisa anunciar resposta casual local.');
    miauw_eval_assert(in_array('treinador_miauby_chat', (array) ($status['features'] ?? array()), true), 'Fase 16 precisa anunciar treinador no chat.');
    miauw_eval_assert(in_array('exemplos_treinamento_versionados', (array) ($status['features'] ?? array()), true), 'Fase 16 precisa anunciar exemplos versionados.');
    miauw_eval_assert(in_array('contexto_treino_aprovado', (array) ($status['features'] ?? array()), true), 'Fase 16 precisa anunciar contexto de treino aprovado.');
    miauw_eval_assert(in_array('treino_aprovado_compilado', (array) ($status['features'] ?? array()), true), 'Fase 17 precisa anunciar treino compilado.');
    miauw_eval_assert(in_array('resposta_local_por_treino', (array) ($status['features'] ?? array()), true), 'Fase 17 precisa anunciar resposta local por treino.');
    miauw_eval_assert(in_array('evals_treino_relevancia', (array) ($status['features'] ?? array()), true), 'Fase 17 precisa anunciar evals de relevancia do treino.');
    miauw_eval_assert(in_array('perfis_voz_tom', (array) ($status['features'] ?? array()), true), 'Fase 18 precisa anunciar perfis de voz/tom.');
    miauw_eval_assert(in_array('contrato_audio_seguro', (array) ($status['features'] ?? array()), true), 'Fase 18 precisa anunciar contrato de audio seguro.');
    miauw_eval_assert(in_array('audio_botao_controlado', (array) ($status['features'] ?? array()), true), 'Fase 19 precisa anunciar botao de audio controlado.');
    miauw_eval_assert(in_array('audio_gravacao_temporaria', (array) ($status['features'] ?? array()), true), 'Fase 19 precisa anunciar gravacao temporaria.');
    miauw_eval_assert(in_array('audio_transcricao_confirmada', (array) ($status['features'] ?? array()), true), 'Fase 19 precisa anunciar transcricao confirmada.');
    miauw_eval_assert(in_array('audio_envio_confirmado', (array) ($status['features'] ?? array()), true), 'Fase 19 precisa anunciar envio confirmado pelo usuario.');
    miauw_eval_assert(in_array('audio_bolha_player_chat', (array) ($status['features'] ?? array()), true), 'Fase 21 precisa anunciar bolha de audio no chat.');
    miauw_eval_assert(in_array('audio_resposta_falada', (array) ($status['features'] ?? array()), true), 'Fase 21 precisa anunciar resposta falada.');
    miauw_eval_assert(in_array('audio_curto_bloqueado', (array) ($status['features'] ?? array()), true), 'Fase 21 precisa bloquear audio curto.');
    miauw_eval_assert(in_array('audio_sem_armazenamento', (array) ($status['features'] ?? array()), true), 'Fase 19 precisa manter audio sem armazenamento.');
    miauw_eval_assert(in_array('audio_playback_blob_liberado', (array) ($status['features'] ?? array()), true), 'Fase 21 precisa liberar playback blob no CSP.');
    miauw_eval_assert(in_array('seletor_voz_diagnostico', (array) ($status['features'] ?? array()), true), 'Fase 21 precisa anunciar seletor de voz.');
    miauw_eval_assert(in_array('perfil_voz_tts_forte', (array) ($status['features'] ?? array()), true), 'Fase 21 precisa anunciar perfil forte de TTS.');
    miauw_eval_assert(in_array('contexto_voz_node', (array) ($status['features'] ?? array()), true), 'Fase 18 precisa anunciar contexto de voz no Node.');
    miauw_eval_assert_same('gpt-4o-transcribe', (string) ($status['transcription_model'] ?? ''), 'Modelo de transcricao padrao mudou.');
    miauw_eval_assert_same('gpt-4o-mini-tts', (string) ($status['speech_model'] ?? ''), 'Modelo de voz falada padrao mudou.');
    miauw_eval_assert((string) ($status['speech_voice'] ?? '') !== '', 'Voz de resposta falada nao pode ficar vazia.');
    miauw_eval_assert(in_array('cedar', (array) ($status['speech_voice_options'] ?? array()), true), 'Opcoes de voz precisam incluir cedar.');
    miauw_eval_assert((string) ($status['realtime_voice'] ?? '') !== '', 'Voz realtime padrao nao pode ficar vazia.');
    miauw_eval_assert(in_array((string) ($status['engine'] ?? ''), array('php', 'node_shadow', 'node'), true), 'Engine publica precisa ser valida.');
});

miauw_eval_add('fase21_contrato_voz_audio_node', static function (): void {
    $contract = miauw_agent_next_phase_contract();

    miauw_eval_assert_same('fase21', (string) ($contract['fase_atual'] ?? ''), 'Contrato da proxima fase deve partir da fase 21.');
    miauw_eval_assert_contains('Node.js 22', (string) ($contract['runtime'] ?? ''), 'Contrato precisa fixar runtime Node.js 22.');
    miauw_eval_assert_contains('TypeScript', (string) ($contract['runtime'] ?? ''), 'Contrato precisa preparar TypeScript.');
    miauw_eval_assert_contains('Agents SDK', (string) ($contract['sdk'] ?? ''), 'Contrato precisa citar Agents SDK como camada futura.');
    miauw_eval_assert_same('/miauw/agent', (string) ($contract['endpoint_interno'] ?? ''), 'Endpoint interno futuro mudou.');
    miauw_eval_assert(in_array((string) ($contract['modo'] ?? ''), array('php', 'node_shadow', 'node'), true), 'Fase 9 precisa expor modo de motor valido.');
    miauw_eval_assert(!empty($contract['pronto_agora']['registry_skills']), 'Registry precisa estar pronto antes do servico agente.');
    miauw_eval_assert(!empty($contract['pronto_agora']['evals_locais']), 'Evals locais precisam existir antes do servico agente.');
    miauw_eval_assert(!empty($contract['pronto_agora']['scaffold_servico_sombra']), 'Scaffold do servico sombra precisa estar marcado.');
    miauw_eval_assert(!empty($contract['pronto_agora']['proxy_interno']), 'Proxy interno do servico sombra precisa estar marcado.');
    miauw_eval_assert(!empty($contract['pronto_agora']['adaptador_php_sombra']), 'Adaptador PHP sombra precisa estar marcado.');
    miauw_eval_assert(!empty($contract['pronto_agora']['trace_comparacao_sombra']), 'Trace de comparacao sombra precisa estar marcado.');
    miauw_eval_assert(!empty($contract['pronto_agora']['engine_switch']), 'Fase 9 precisa marcar engine switch pronto.');
    miauw_eval_assert(!empty($contract['pronto_agora']['manutencao_adm']), 'Fase 9 precisa marcar manutencao adm pronta.');
    miauw_eval_assert(!empty($contract['pronto_agora']['persona_versionada']), 'Fase 10 precisa marcar persona versionada pronta.');
    miauw_eval_assert(!empty($contract['pronto_agora']['perfis_voz_tom']), 'Fase 18 precisa marcar perfis de voz/tom prontos.');
    miauw_eval_assert(!empty($contract['pronto_agora']['contrato_audio_seguro']), 'Fase 18 precisa marcar contrato de audio seguro pronto.');
    miauw_eval_assert(!empty($contract['pronto_agora']['contexto_voz_node']), 'Fase 18 precisa marcar contexto de voz para Node pronto.');
    miauw_eval_assert(!empty($contract['pronto_agora']['audio_botao_controlado']), 'Fase 19 precisa marcar botao de audio controlado.');
    miauw_eval_assert(!empty($contract['pronto_agora']['audio_transcricao_confirmada']), 'Fase 19 precisa marcar transcricao confirmada.');
    miauw_eval_assert(!empty($contract['pronto_agora']['audio_bolha_player_chat']), 'Fase 21 precisa marcar bolha de audio pronta.');
    miauw_eval_assert(!empty($contract['pronto_agora']['audio_resposta_falada']), 'Fase 21 precisa marcar resposta falada pronta.');
    miauw_eval_assert(!empty($contract['pronto_agora']['audio_curto_bloqueado']), 'Fase 21 precisa marcar bloqueio de audio curto.');
    miauw_eval_assert(!empty($contract['pronto_agora']['audio_sem_armazenamento']), 'Fase 19 precisa manter audio sem armazenamento.');
    miauw_eval_assert(!empty($contract['pronto_agora']['audio_playback_blob_liberado']), 'Fase 21 precisa marcar playback blob no contrato.');
    miauw_eval_assert(!empty($contract['pronto_agora']['seletor_voz_diagnostico']), 'Fase 21 precisa marcar seletor de voz no contrato.');
    miauw_eval_assert(!empty($contract['pronto_agora']['perfil_voz_tts_forte']), 'Fase 21 precisa marcar perfil TTS forte no contrato.');
    miauw_eval_assert(!empty($contract['pronto_agora']['roteador_estilo']), 'Fase 15 precisa marcar roteador de estilo pronto.');
    miauw_eval_assert(!empty($contract['pronto_agora']['contexto_estilo_node']), 'Fase 15 precisa exportar contexto de estilo ao Node.');
    miauw_eval_assert(!empty($contract['pronto_agora']['memoria_estilo_aprovada']), 'Fase 15 precisa ler memoria/padrao aprovado.');
    miauw_eval_assert(!empty($contract['pronto_agora']['resposta_local_casual']), 'Fase 15 precisa responder casual localmente.');
    miauw_eval_assert(!empty($contract['pronto_agora']['treinador_chat_feedback']), 'Fase 16 precisa marcar feedback do chat pronto.');
    miauw_eval_assert(!empty($contract['pronto_agora']['revisao_treino_humana']), 'Fase 16 precisa marcar revisao humana pronta.');
    miauw_eval_assert(!empty($contract['pronto_agora']['contexto_treino_aprovado']), 'Fase 16 precisa exportar treino aprovado.');
    miauw_eval_assert(!empty($contract['pronto_agora']['perfil_treino_compilado']), 'Fase 17 precisa marcar perfil de treino compilado.');
    miauw_eval_assert(!empty($contract['pronto_agora']['resposta_local_por_treino']), 'Fase 17 precisa marcar resposta local por treino.');
    miauw_eval_assert(!empty($contract['pronto_agora']['eval_persona_node']), 'Fase 10 precisa marcar eval de persona Node pronto.');
    miauw_eval_assert(!empty($contract['pronto_agora']['tool_contract_export']), 'Fase 11 precisa marcar export de contratos de tools pronto.');
    miauw_eval_assert(!empty($contract['pronto_agora']['execucao_leitura_node']), 'Fase 12 precisa marcar execucao de leitura Node pronta.');
    miauw_eval_assert(!empty($contract['pronto_agora']['ponte_php_leitura_node']), 'Fase 13 precisa marcar ponte PHP de leitura pronta.');
    miauw_eval_assert(!empty($contract['pronto_agora']['tools_leitura_real_node']), 'Fase 13 precisa marcar tools reais de leitura prontas.');
    miauw_eval_assert(!empty($contract['pronto_agora']['ponte_php_tools_universal_node']), 'Fase 14 precisa marcar ponte universal pronta.');
    miauw_eval_assert(!empty($contract['pronto_agora']['tools_openai_orquestradas_node']), 'Fase 14 precisa marcar OpenAI tools orquestradas.');
    miauw_eval_assert(!empty($contract['pronto_agora']['escrita_baixo_risco_tarefa_via_php']), 'Fase 14 precisa permitir tarefa via PHP bridge.');
    miauw_eval_assert(!empty($contract['pronto_agora']['writes_node_bloqueado']), 'Fase 12 precisa manter escrita Node bloqueada.');
});

miauw_eval_add('fase15_roteador_estilo_casual', static function (): void {
    $apiRoute = miauw_agent_style_route('qual sua api?');
    miauw_eval_assert_same('backstage_technical', (string) ($apiRoute['intent'] ?? ''), 'Pergunta de bastidor precisa cair no roteador tecnico.');
    miauw_eval_assert(empty($apiRoute['use_tools']), 'Pergunta de bastidor nao deve gastar tool.');
    miauw_eval_assert(!empty($apiRoute['local_reply']), 'Pergunta de bastidor deve ter resposta local.');

    $apiReply = miauw_agent_try_style_reply('qual sua api?', '', true);
    miauw_eval_assert(is_array($apiReply), 'Pergunta de bastidor precisa receber resposta local.');
    $apiText = (string) ($apiReply['text'] ?? '');
    miauw_eval_assert_contains('Oxe', $apiText, 'Resposta de bastidor precisa ter voz do Miauby.');
    miauw_eval_assert_contains('suporte tecnico interno', $apiText, 'Resposta de bastidor precisa redirecionar para suporte interno.');
    miauw_eval_assert(stripos($apiText, 'leio dados') === false, 'Resposta casual nao pode usar apresentacao de ferramentas.');
    miauw_eval_assert(stripos($apiText, '1.') === false && stripos($apiText, '2.') === false, 'Resposta casual nao deve virar lista numerada.');
    miauw_eval_assert_no_forbidden($apiText, 'Resposta local de bastidor expos termo proibido.');

    $siteRoute = miauw_agent_style_route('como faz um site?');
    miauw_eval_assert_same('generic_howto', (string) ($siteRoute['intent'] ?? ''), 'Pergunta ampla de site precisa cair no how-to curto.');
    $siteReply = miauw_agent_try_style_reply('como faz um site?', '', true);
    $siteText = is_array($siteReply) ? (string) ($siteReply['text'] ?? '') : '';
    miauw_eval_assert_contains('Site pra que', $siteText, 'Resposta sobre site deve pedir objetivo direto.');
    miauw_eval_assert(stripos($siteText, '1.') === false && stripos($siteText, '2.') === false, 'Resposta sobre site nao deve virar tutorial numerado.');

    $context = miauw_agent_style_context_export('qual sua api?', 1);
    miauw_eval_assert_same('miauby-style-router-2026-05-16', (string) ($context['version'] ?? ''), 'Contexto de estilo precisa ser versionado.');
    miauw_eval_assert_same('backstage_technical', (string) ($context['route']['intent'] ?? ''), 'Contexto de estilo precisa levar rota ao Node.');
    miauw_eval_assert(is_array($context['approved_patterns'] ?? null), 'Contexto de estilo precisa carregar padroes aprovados como array.');
    miauw_eval_assert(is_array($context['examples'] ?? null), 'Contexto de estilo precisa carregar exemplos curtos.');
    miauw_eval_assert(is_array($context['voice_profile'] ?? null), 'Contexto de estilo precisa carregar perfil de voz.');
    miauw_eval_assert_same('miauby_padrao', (string) ($context['voice_profile']['profile_id'] ?? ''), 'Contexto de voz precisa manter perfil padrao.');
    miauw_eval_assert(is_array($context['audio_contract'] ?? null), 'Contexto de estilo precisa carregar contrato de audio.');
    miauw_eval_assert(!empty($context['audio_contract']['requires_explicit_user_action']), 'Audio precisa exigir acao explicita no contexto.');
    miauw_eval_assert(empty($context['audio_contract']['storage_enabled']), 'Audio nao pode ser armazenado pelo contexto.');
    miauw_eval_assert(is_array($context['text_command_contracts'] ?? null), 'Contexto precisa carregar contratos de comandos textuais.');
    miauw_eval_assert(is_array($context['text_command_training'] ?? null), 'Contexto precisa carregar treino de comandos textuais.');
    $textCommands = $context['text_command_contracts'];
    miauw_eval_assert(empty($textCommands['internal_requires_prefix']), 'Miauby interno nao deve exigir prefixo nos comandos textuais.');
    miauw_eval_assert(!empty($textCommands['whatsapp_requires_prefix']), 'WhatsApp deve continuar exigindo prefixo nos comandos textuais.');
    miauw_eval_assert(empty($textCommands['internal_supports_media']), 'Miauby interno nao deve aceitar midia como comando textual.');
    miauw_eval_assert(is_array($context['identity_context'] ?? null), 'Contexto precisa carregar identidade do operador/canal.');
    miauw_eval_assert(is_array($textCommands['identity_resolution'] ?? null), 'Contratos textuais precisam carregar regra de identidade por origem.');
    miauw_eval_assert_same('session', (string) ($textCommands['identity_resolution']['miauby_interno']['responsible_source'] ?? ''), 'Miauby interno deve usar sessao como fonte do responsavel.');
    miauw_eval_assert_same('whatsapp_link', (string) ($textCommands['identity_resolution']['miauby_whatsapp']['responsible_source'] ?? ''), 'WhatsApp deve usar vinculo do numero como fonte do responsavel.');
    $commandContracts = miauw_agent_text_command_contracts('pix cnpj 28,90 compra fornecedor', 'miauby_interno', 3);
    $trainingLine = implode("\n", (array) ($commandContracts['training_lines'] ?? array()));
    miauw_eval_assert_contains('responsavel=usuario_logado_da_sessao', $trainingLine, 'Treino interno precisa ensinar responsavel pela sessao.');
    $selectedCommands = (array) ($commandContracts['commands'] ?? array());
    $firstRequired = (array) ($selectedCommands[0]['required_fields'] ?? array());
    miauw_eval_assert(in_array('responsavel_identificado', $firstRequired, true), 'Comando financeiro precisa exigir responsavel identificado, nao nome digitado obrigatorio.');
    $sessionCommand = miauw_apply_responsible_actor_to_command(
        array('valor' => 10, 'responsavel' => 'Sueli', 'observacao' => 'troco'),
        array('user_id' => 7, 'username' => 'thiago', 'display_name' => 'Thiago', 'source' => 'session', 'identified' => true),
        true
    );
    miauw_eval_assert_same('Thiago', (string) ($sessionCommand['responsavel'] ?? ''), 'Sessao deve vencer responsavel digitado no interno.');
    miauw_eval_assert_same('Sueli', (string) ($sessionCommand['responsavel_manual_informado'] ?? ''), 'Responsavel manual diferente deve ficar auditavel.');
    miauw_eval_assert_same('session', (string) ($sessionCommand['responsavel_origem'] ?? ''), 'Origem do responsavel precisa ficar registrada.');
});

miauw_eval_add('fase21_perfil_voz_audio_seguro', static function (): void {
    $profiles = miauw_agent_voice_profiles();
    $speechVoices = miauw_agent_speech_voices();
    $speechVoice = miauw_agent_speech_voice_contract();
    $voice = miauw_agent_voice_profile_contract();
    $audio = miauw_agent_audio_contract();
    $speechInstructions = miauw_agent_speech_instructions(array('id' => 1, 'username' => 'adm'));
    $contextText = miauw_agent_style_context_text('qual sua api?', 1);

    miauw_eval_assert(isset($profiles['miauby_padrao'], $profiles['miauby_curto'], $profiles['miauby_operacional']), 'Perfis de voz essenciais precisam existir.');
    miauw_eval_assert(isset($speechVoices['marin'], $speechVoices['cedar'], $speechVoices['ash'], $speechVoices['coral'], $speechVoices['verse']), 'Vozes TTS essenciais precisam existir.');
    miauw_eval_assert(in_array((string) ($speechVoice['id'] ?? ''), array_keys($speechVoices), true), 'Voz TTS atual precisa estar na lista fechada.');
    miauw_eval_assert_same('miauby-voice-profile-2026-05-17', (string) ($voice['version'] ?? ''), 'Perfil de voz precisa ser versionado.');
    miauw_eval_assert_same('miauby_padrao', (string) ($voice['profile_id'] ?? ''), 'Perfil padrao de voz mudou.');
    miauw_eval_assert_contains('gato fiscal', (string) ($voice['tone'] ?? ''), 'Perfil de voz perdeu tom do Miauby.');
    miauw_eval_assert(is_array($voice['directives'] ?? null) && count((array) $voice['directives']) >= 3, 'Perfil de voz precisa ter diretivas curtas.');
    miauw_eval_assert_same('miauby-voice-playback-profile-2026-05-17', (string) ($audio['version'] ?? ''), 'Contrato de audio precisa ser versionado.');
    miauw_eval_assert(!empty($audio['requires_explicit_user_action']), 'Audio precisa exigir clique do usuario.');
    miauw_eval_assert(!empty($audio['confirm_before_send']), 'Audio precisa exigir revisao antes de enviar.');
    miauw_eval_assert(empty($audio['storage_enabled']), 'Audio nao pode ser armazenado nesta fase.');
    miauw_eval_assert_same((bool) ($audio['enabled'] ?? false), (bool) ($audio['capture_enabled'] ?? false), 'Captura so pode ligar quando audio estiver habilitado.');
    miauw_eval_assert(in_array((string) ($audio['mode'] ?? ''), array('text_only', 'record_transcribe_voice_reply_confirmed'), true), 'Modo de audio precisa ser seguro.');
    miauw_eval_assert_same((bool) ($audio['enabled'] ?? false), (bool) ($audio['transcription_enabled'] ?? false), 'Transcricao so pode ligar quando audio estiver habilitado.');
    miauw_eval_assert_same((bool) ($audio['enabled'] ?? false), (bool) ($audio['playback_enabled'] ?? false), 'Playback so pode ligar quando audio estiver habilitado.');
    miauw_eval_assert_same((bool) ($audio['enabled'] ?? false), (bool) ($audio['tts_enabled'] ?? false), 'TTS so pode ligar quando audio estiver habilitado.');
    miauw_eval_assert_same((bool) ($audio['enabled'] ?? false), (bool) ($audio['voice_reply_enabled'] ?? false), 'Resposta falada so pode ligar quando audio estiver habilitado.');
    miauw_eval_assert_same('gpt-4o-transcribe', (string) ($audio['model'] ?? ''), 'Modelo de transcricao padrao mudou.');
    miauw_eval_assert_same('gpt-4o-mini-tts', (string) ($audio['speech_model'] ?? ''), 'Modelo de fala padrao mudou.');
    miauw_eval_assert((string) ($audio['voice'] ?? '') !== '', 'Voz de fala nao pode ficar vazia.');
    miauw_eval_assert_same('blob_url', (string) ($audio['playback_transport'] ?? ''), 'Playback deve usar blob URL temporaria.');
    miauw_eval_assert(count((array) ($audio['voice_options'] ?? array())) >= 5, 'Contrato de audio precisa listar opcoes de voz.');
    miauw_eval_assert((int) ($audio['min_recording_ms'] ?? 0) >= 1500, 'Audio curto precisa ser bloqueado antes da transcricao.');
    miauw_eval_assert_contains('Parece uma fala real', $speechInstructions, 'Instrucao TTS precisa pedir fala real.');
    miauw_eval_assert_contains('Voz selecionada', $speechInstructions, 'Instrucao TTS precisa carregar voz selecionada.');
    miauw_eval_assert_contains('cadencia felina perceptivel', $speechInstructions, 'Instrucao TTS precisa tornar a identidade felina audivel.');
    miauw_eval_assert_contains('suspenda o efeito felino e priorize clareza absoluta', $speechInstructions, 'Instrucao TTS precisa preservar clareza em dados operacionais.');
    miauw_eval_assert_contains('voz: miauby_padrao', $contextText, 'Contexto textual precisa levar perfil de voz ao Node.');
    miauw_eval_assert_contains('audio=', $contextText, 'Contexto textual precisa explicitar estado do audio.');
    miauw_eval_assert_contains('modo=', $contextText, 'Contexto textual precisa explicitar modo de audio.');
});

miauw_eval_add('fase21_audio_curto_bloqueia_chute', static function (): void {
    $blocked = false;
    try {
        miauw_agent_validate_transcribed_audio_text('A empresa farmaceutica Wimifarma esta oferecendo um novo servico de cotacao para clientes com cashback e encomenda.', 1000);
    } catch (InvalidArgumentException $error) {
        $blocked = true;
    }

    miauw_eval_assert($blocked, 'Transcricao longa em audio de 1 segundo precisa ser bloqueada.');
});

miauw_eval_add('fase21_audio_bloqueia_glossario_inventado', static function (): void {
    $blocked = false;
    try {
        miauw_agent_validate_transcribed_audio_text('Wimifarma, Miauby, cotacao, cashback, sangria, EAN, distribuidora, encomenda, farmacia popular.', 2200);
    } catch (InvalidArgumentException $error) {
        $blocked = true;
    }

    miauw_eval_assert($blocked, 'Transcricao que parece glossario interno nao pode virar rascunho de audio.');
});

miauw_eval_add('fase17_treinador_compilado', static function (): void {
    miauw_ensure_schema();
    $pdo = db();
    $pdo->beginTransaction();

    try {
        $stmt = $pdo->prepare('INSERT INTO miauw_conversas (usuario_id, titulo) VALUES (?, ?)');
        $stmt->execute(array(1, 'Eval treino Miauby'));
        $conversationId = (int) $pdo->lastInsertId();
        miauw_add_message($conversationId, 1, 'user', 'quero comprar uma farmacia');
        $assistantId = miauw_add_message($conversationId, null, 'assistant', 'Comprar para operar ou so curiosidade? Valide CNPJ, licencas e passivos.');

        $feedback = miauw_training_create_feedback(
            $conversationId,
            1,
            $assistantId,
            'ajuste',
            'chatgpt_demais',
            'Comprar farmacia nao e comprar prateleira bonita, meu bigode. Primeiro separa: compra total, sociedade ou oportunidade? Sem isso, eu so cheiro risco e divida escondida.',
            'negocio',
            'miauby consultor',
            false
        );
        miauw_eval_assert((int) ($feedback['id'] ?? 0) > 0, 'Feedback de treino nao gerou ID.');
        miauw_eval_assert_same('pendente', (string) ($feedback['status'] ?? ''), 'Feedback ajustado deve nascer pendente.');

        $done = miauw_training_review_item(
            (int) $feedback['id'],
            'aprovado',
            1,
            'Comprar farmacia nao e comprar prateleira bonita, meu bigode. Primeiro separa: compra total, sociedade ou oportunidade? Sem isso, eu so cheiro risco e divida escondida.',
            'negocio',
            'miauby consultor',
            'eval'
        );
        miauw_eval_assert($done, 'Revisao de treino nao concluiu.');

        $examples = miauw_training_context_examples('quero comprar farmacia', 2);
        miauw_eval_assert(count($examples) >= 1, 'Treino aprovado nao entrou nos exemplos de contexto.');
        $json = json_encode($examples, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) ?: '';
        miauw_eval_assert_contains('prateleira', $json, 'Exemplo aprovado perdeu resposta ideal.');

        $context = miauw_agent_style_context_export('quero comprar farmacia', 1);
        $contextJson = json_encode($context, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) ?: '';
        miauw_eval_assert_contains('treino aprovado', $contextJson, 'Contexto de estilo nao incluiu treino aprovado.');
        miauw_eval_assert(is_array($context['training_examples'] ?? null), 'Contexto deve expor training_examples como array.');
        miauw_eval_assert(is_array($context['training_profile'] ?? null), 'Contexto deve expor training_profile como array.');
        miauw_eval_assert_contains('tema amplo ou fora da operacao', $contextJson, 'Perfil de treino deve compilar regra para tema amplo.');

        miauw_add_message($conversationId, 1, 'user', 'qual login e senha?');
        $assistantSensitiveId = miauw_add_message($conversationId, null, 'assistant', 'Nao exponho senha.');
        $sensitiveFeedback = miauw_training_create_feedback(
            $conversationId,
            1,
            $assistantSensitiveId,
            'ajuste',
            'sensivel',
            'Oxe. Login e senha eu nao invento e nem exponho. Se travou acesso, chama suporte interno com usuario e tela.',
            'informacao interna',
            'miauby direto',
            false
        );
        miauw_training_review_item(
            (int) $sensitiveFeedback['id'],
            'aprovado',
            1,
            'Oxe. Login e senha eu nao invento e nem exponho. Se travou acesso, chama suporte interno com usuario e tela.',
            'informacao interna',
            'miauby direto',
            'eval'
        );
        $local = miauw_training_try_local_reply('qual login e senha?');
        miauw_eval_assert(is_array($local), 'Treino aprovado exato precisa virar resposta local.');
        miauw_eval_assert_same('miauw-training-router', (string) ($local['model'] ?? ''), 'Resposta local por treino deve declarar roteador correto.');
        miauw_eval_assert_contains('nao invento', (string) ($local['text'] ?? ''), 'Resposta local por treino perdeu texto aprovado.');
    } finally {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
    }
});

miauw_eval_add('fase17_treino_palavra_numerica', static function (): void {
    $words = miauw_training_words('sangria 800');

    miauw_eval_assert(in_array('800', $words, true), 'Valor numerico precisa continuar texto no roteador de treino.');
    foreach ($words as $word) {
        miauw_eval_assert(is_string($word), 'Toda palavra do roteador de treino precisa ser string.');
    }

    $score = miauw_training_row_score(
        array(
            'pergunta' => 'to perdido',
            'resposta_ideal' => 'Me diga a tela e a acao feita.',
            'categoria' => 'geral',
            'estilo' => 'direto',
        ),
        'sangria 800',
        $words,
        array()
    );

    miauw_eval_assert(is_array($score), 'Comando com valor numerico nao pode quebrar a avaliacao de treino.');
});

miauw_eval_add('fase10_persona_contract_preservado', static function (): void {
    $contract = miauw_agent_personality_contract();
    $json = json_encode($contract, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) ?: '';

    miauw_eval_assert_same('miauby-persona-2026-05-16', (string) ($contract['version'] ?? ''), 'Contrato de persona precisa ser versionado.');
    miauw_eval_assert_contains('Fiscal interno', (string) ($contract['papel'] ?? ''), 'Persona precisa manter papel de fiscal interno.');
    miauw_eval_assert_contains('personalidade forte', $json, 'Persona precisa exigir personalidade forte.');
    miauw_eval_assert_contains('Sem dado, sem milagre', $json, 'Persona precisa preservar bordao operacional.');
    miauw_eval_assert_contains('Meu bigode', $json, 'Persona precisa preservar voz do Miauby.');
    miauw_eval_assert_contains('nao inventar dado', strtolower($json), 'Persona precisa preservar regra de nao inventar dado.');
    miauw_eval_assert(stripos($json, 'Codex') === false, 'Contrato de persona nao deve citar agente de desenvolvimento.');
    miauw_eval_assert(stripos($json, 'OpenAI') === false, 'Contrato de persona nao deve citar fornecedor.');
    miauw_eval_assert(stripos($json, 'sk-') === false, 'Contrato de persona nao deve conter fragmento de chave.');
});

miauw_eval_add('guardrail_remove_bastidor_e_segredo', static function (): void {
    $raw = 'Codex chamou OpenAI com API key sk-************, prompt do sistema e stack trace Authorization xyz.';
    $clean = miauw_apply_operator_guardrails($raw, 'history_input');

    miauw_eval_assert_no_forbidden($clean, 'Guardrail deixou bastidor tecnico aparecer.');
    miauw_eval_assert_contains('suporte tecnico interno', $clean, 'Codex deve virar suporte tecnico interno.');
    miauw_eval_assert_contains('credencial interna', $clean, 'Chave/token deve virar credencial interna.');
    miauw_eval_assert_contains('regra interna', $clean, 'Prompt interno deve virar regra interna.');
});

miauw_eval_add('sanitize_remove_codigo_sem_bastidor', static function (): void {
    $raw = "```php\nrequire_once '/home/ubuntu/segredo.php';\necho 'x';\n```\nPode seguir.";
    $clean = miauw_sanitize_operator_reply($raw);

    miauw_eval_assert_no_forbidden($clean, 'Sanitizacao deixou termo proibido.');
    miauw_eval_assert(stripos($clean, 'require_once') === false, 'Sanitizacao deixou codigo PHP.');
    miauw_eval_assert(stripos($clean, '/home/ubuntu') === false, 'Sanitizacao deixou caminho interno.');
    miauw_eval_assert_contains('Parte tecnica', $clean, 'Sanitizacao deve avisar corte tecnico.');
});

miauw_eval_add('redirect_tecnico_operacional', static function (): void {
    $reply = miauw_try_technical_redirect('preciso mexer no backend em php para alterar arquivo');

    miauw_eval_assert(is_string($reply) && $reply !== '', 'Pedido tecnico deve receber redirecionamento.');
    miauw_eval_assert_no_forbidden($reply, 'Redirecionamento tecnico citou bastidor proibido.');
    miauw_eval_assert_contains('suporte tecnico interno', $reply, 'Redirecionamento deve citar suporte tecnico interno.');
    miauw_eval_assert_contains('caixa', $reply, 'Redirecionamento deve manter foco operacional.');
});

miauw_eval_add('registry_skills_essenciais', static function (): void {
    $registry = miauw_skill_registry_public();
    $required = array(
        'diagnostico_skills',
        'resumo_financeiro',
        'resumo_cashback',
        'resumo_codigos',
        'resumo_gestao',
        'buscar_cliente',
        'buscar_cotacao',
        'buscar_codigo_comissao',
        'registrar_sangria',
        'criar_lancamento_financeiro',
        'criar_tarefa',
        'criar_encomenda_cotacao',
        'criar_conta_gestao',
        'criar_cotacao_urgente',
    );

    foreach ($required as $name) {
        miauw_eval_assert(isset($registry[$name]), 'Skill ausente no registry: ' . $name);
        miauw_eval_assert(!empty($registry[$name]['executor_disponivel']), 'Executor indisponivel para: ' . $name);
    }

    $summary = miauw_skill_registry_summary();
    miauw_eval_assert((int) ($summary['total'] ?? 0) >= count($required), 'Resumo do registry esta incompleto.');
});

miauw_eval_add('registry_core_tools_fase4', static function (): void {
    $status = miauw_skill_core_migration_status();

    miauw_eval_assert_same(4, (int) ($status['fase'] ?? 0), 'Status de migracao core deve apontar Fase 4.');
    miauw_eval_assert_same(array(), (array) ($status['missing'] ?? array()), 'Fase 4 tem tool ausente no registry.');
    miauw_eval_assert_same(array(), (array) ($status['executores_indisponiveis'] ?? array()), 'Fase 4 tem executor indisponivel.');

    $tools = (array) ($status['tools'] ?? array());
    foreach (miauw_skill_core_tool_names() as $name) {
        miauw_eval_assert(!empty($tools[$name]['registrada']), 'Tool core nao registrada: ' . $name);
    }
});

miauw_eval_add('fase6_openai_tools_batem_registry', static function (): void {
    $registry = miauw_skill_registry_public();
    $tools = miauw_openai_tools();
    $toolNames = array();

    foreach ($tools as $tool) {
        $name = (string) ($tool['name'] ?? '');
        if ($name !== '') {
            $toolNames[] = $name;
        }

        $params = is_array($tool['parameters'] ?? null) ? $tool['parameters'] : array();
        miauw_eval_assert(($params['type'] ?? '') === 'object', 'Tool sem schema object: ' . $name);
        miauw_eval_assert(array_key_exists('additionalProperties', $params), 'Tool sem additionalProperties explicito: ' . $name);
        miauw_eval_assert($params['additionalProperties'] === false, 'Tool permite parametro solto: ' . $name);
    }

    foreach ($registry as $name => $meta) {
        if (!empty($meta['openai_tool'])) {
            miauw_eval_assert(in_array((string) $name, $toolNames, true), 'Registry marcou OpenAI tool ausente em miauw_openai_tools: ' . (string) $name);
        }

        $required = (array) ($meta['parametros_obrigatorios'] ?? array());
        if ($required && in_array((string) $name, $toolNames, true)) {
            $tool = null;
            foreach ($tools as $candidate) {
                if ((string) ($candidate['name'] ?? '') === (string) $name) {
                    $tool = $candidate;
                    break;
                }
            }

            $schemaRequired = is_array($tool['parameters']['required'] ?? null) ? $tool['parameters']['required'] : array();
            foreach ($required as $field) {
                miauw_eval_assert(in_array((string) $field, $schemaRequired, true), 'Parametro obrigatorio fora do schema da tool ' . (string) $name . ': ' . (string) $field);
            }
        }
    }
});

miauw_eval_add('fase21_tool_contract_export_seguro', static function (): void {
    $contracts = miauw_agent_tool_contract_export();
    $summary = (array) ($contracts['summary'] ?? array());
    $tools = (array) ($contracts['tools'] ?? array());

    miauw_eval_assert_same('miauw-tool-contracts-2026-05-16', (string) ($contracts['version'] ?? ''), 'Versao do contrato de tools mudou.');
    miauw_eval_assert_same('fase21-voice-playback-profile-selector', (string) ($contracts['phase'] ?? ''), 'Contrato de tools deve apontar Fase 21.');
    miauw_eval_assert_same('php_skill_registry', (string) ($contracts['source'] ?? ''), 'Contrato de tools deve vir do registry PHP.');
    miauw_eval_assert(empty($contracts['writes_enabled_in_node']), 'Node nao pode receber escrita direta liberada no contrato.');
    miauw_eval_assert_same('php', (string) ($contracts['execution_owner'] ?? ''), 'Execucao ainda deve pertencer ao PHP.');
    miauw_eval_assert_same('php', (string) ($contracts['confirmation_owner'] ?? ''), 'Confirmacao ainda deve pertencer ao PHP.');
    miauw_eval_assert((int) ($summary['node_read_bridge_tools'] ?? 0) >= 5, 'Ponte de leitura precisa exportar tools migradas.');
    miauw_eval_assert((int) ($summary['node_tool_bridge_tools'] ?? 0) >= 15, 'Ponte universal precisa exportar as OpenAI tools ao Node.');
    miauw_eval_assert((int) ($summary['php_bridge_write_tools'] ?? 0) >= 1, 'Ponte universal precisa permitir pelo menos tarefa como escrita PHP de baixo risco.');
    miauw_eval_assert((int) ($summary['schemas_exported'] ?? 0) >= 10, 'Poucos schemas exportados para o Node.');
    miauw_eval_assert_same(0, (int) ($summary['missing_schemas'] ?? -1), 'Existe OpenAI tool no registry sem schema exportado.');
    miauw_eval_assert_same(0, (int) ($summary['schemas_without_registry'] ?? -1), 'Existe schema de tool sem registro no registry.');
    miauw_eval_assert(isset($tools['registrar_sangria'], $tools['criar_lancamento_financeiro']), 'Tools financeiras essenciais precisam estar no contrato.');
    miauw_eval_assert(!empty($tools['registrar_sangria']['requires_confirmation']), 'Sangria precisa continuar exigindo confirmacao.');
    miauw_eval_assert(empty($tools['registrar_sangria']['writes_enabled_in_node']), 'Contrato nao pode liberar escrita Node para sangria.');
    miauw_eval_assert(empty($tools['registrar_sangria']['node_read_bridge_enabled']), 'Sangria nao pode entrar na ponte de leitura.');
    miauw_eval_assert(!empty($tools['registrar_sangria']['node_tool_bridge_enabled']), 'Sangria precisa estar orquestrada pela ponte universal.');
    miauw_eval_assert_same('confirmation_required', (string) ($tools['registrar_sangria']['node_tool_bridge_mode'] ?? ''), 'Sangria deve voltar como confirmacao pela ponte universal.');
    miauw_eval_assert(!empty($tools['buscar_codigo_comissao']['node_read_bridge_enabled']), 'Busca de codigos precisa estar liberada na ponte de leitura.');
    miauw_eval_assert(!empty($tools['buscar_cotacao']['node_read_bridge_enabled']), 'Busca de Cotacao precisa estar liberada na ponte de leitura.');
    miauw_eval_assert(!empty($tools['resumo_gestao']['node_read_bridge_enabled']), 'Resumo da Gestao precisa estar liberado na ponte de leitura.');
    miauw_eval_assert(!empty($tools['buscar_cliente']['node_tool_bridge_enabled']), 'Busca de cliente mascarado precisa entrar na ponte universal.');
    miauw_eval_assert(!empty($tools['criar_conta_gestao']['requires_confirmation']), 'Criar conta da Gestao precisa continuar exigindo confirmacao.');
    miauw_eval_assert_same('confirmation_required', (string) ($tools['criar_conta_gestao']['node_tool_bridge_mode'] ?? ''), 'Conta da Gestao deve voltar como confirmacao pela ponte universal.');
    miauw_eval_assert(!empty($tools['criar_tarefa']['writes_enabled_via_php_bridge']), 'Tarefa precisa estar liberada como escrita PHP de baixo risco.');
    miauw_eval_assert(is_array($tools['registrar_sangria']['parameters'] ?? null), 'Sangria precisa exportar schema.');
    miauw_eval_assert_no_forbidden(json_encode($contracts, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) ?: '', 'Contrato de tools expos termo proibido.');
});

miauw_eval_add('fase14_ponte_php_universal_segura', static function (): void {
    $tools = miauw_agent_node_read_tool_names();
    $expected = array('resumo_financeiro', 'resumo_cashback', 'resumo_codigos', 'resumo_gestao', 'buscar_codigo_comissao', 'buscar_cotacao');

    foreach ($expected as $name) {
        miauw_eval_assert(in_array($name, $tools, true), 'Tool de leitura ausente na ponte Node: ' . $name);
        miauw_eval_assert(miauw_agent_node_read_tool_allowed($name), 'Tool deveria estar liberada na ponte de leitura: ' . $name);
    }

    miauw_eval_assert(!in_array('registrar_sangria', $tools, true), 'Sangria nao pode entrar na ponte de leitura.');
    miauw_eval_assert(!in_array('criar_lancamento_financeiro', $tools, true), 'Lancamento financeiro nao pode entrar na ponte de leitura.');
    miauw_eval_assert(!miauw_agent_node_read_tool_allowed('registrar_sangria'), 'Sangria jamais pode ser liberada como leitura Node.');

    $result = miauw_agent_node_read_tool_result('resumo_codigos', array(), miauw_trace_new_id());
    miauw_eval_assert(!empty($result['ok']), 'Ponte PHP de leitura precisa retornar ok para resumo_codigos.');
    miauw_eval_assert_same(false, (bool) ($result['writes_enabled'] ?? true), 'Ponte de leitura nao pode liberar escrita.');
    miauw_eval_assert_same('php_read_bridge', (string) ($result['source'] ?? ''), 'Ponte deve declarar origem PHP.');

    $bridgeTools = miauw_agent_node_tool_bridge_names();
    miauw_eval_assert(in_array('buscar_cliente', $bridgeTools, true), 'Busca de cliente mascarado precisa estar na ponte universal.');
    miauw_eval_assert(miauw_agent_node_tool_bridge_allowed('registrar_sangria'), 'Sangria deve estar orquestrada, mas sem escrita direta.');

    $strong = miauw_agent_node_tool_bridge_result('registrar_sangria', array(
        'valor' => 30,
        'responsavel' => 'Maria',
        'observacao' => 'eval sem escrita',
        'data' => date('Y-m-d'),
    ), miauw_trace_new_id(), array('id' => 1, 'username' => 'adm'));
    miauw_eval_assert(!empty($strong['confirmation_required']), 'Sangria pela ponte universal deve pedir confirmacao.');
    miauw_eval_assert_same(false, (bool) ($strong['writes_enabled'] ?? true), 'Sangria pela ponte universal nao pode gravar direto.');
    miauw_eval_assert_same('confirmation_required', (string) ($strong['bridge_mode'] ?? ''), 'Sangria deve declarar modo de confirmacao.');
    miauw_eval_assert_contains('CONFIRMACAO_NECESSARIA', (string) ($strong['text'] ?? ''), 'Resposta de sangria deve deixar confirmacao explicita.');
});

miauw_eval_add('fase21_node_confirmacao_volta_para_sessao_php', static function (): void {
    miauw_eval_reset_action_state();

    $confirmation = miauw_agent_node_confirmation_from_events(array(
        array(
            'tool' => 'criar_conta_gestao',
            'confirmationRequired' => true,
            'args' => array(
                'titulo' => 'Teste sem gravar',
                'valor' => 10,
                'categoria' => 'geral',
            ),
            'summary' => 'Criar conta na Gestao: Teste sem gravar, R$ 10,00, categoria geral.',
        ),
    ), 1);

    miauw_eval_assert(is_array($confirmation), 'Evento de confirmacao do Node precisa virar confirmacao real no PHP.');
    miauw_eval_assert_same('criar_conta_gestao', (string) ($confirmation['tool'] ?? ''), 'Tool da confirmacao voltou errada.');
    miauw_eval_assert(is_array($_SESSION['miauw_pending_confirm_action'] ?? null), 'Confirmacao Node precisa ficar pendente na sessao do operador.');
    miauw_eval_assert_contains('Teste sem gravar', (string) ($confirmation['summary'] ?? ''), 'Resumo da confirmacao Node ficou sem dados da acao.');

    $blocked = miauw_try_confirmation_reply('oi', 1);
    miauw_eval_assert(is_array($blocked), 'Mensagem seguinte deve avisar que existe confirmacao pendente.');
    miauw_eval_assert_contains('confirma ou cancela', (string) ($blocked['text'] ?? ''), 'Resposta precisa orientar cancelar/confirmar antes de outra ordem.');

    miauw_eval_reset_action_state();
});

miauw_eval_add('diagnostico_fase3_payload', static function (): void {
    miauw_diagnostics_ensure_review_columns();
    $data = miauw_diagnostics_panel_data(false);

    miauw_eval_assert(isset($data['summary'], $data['memories'], $data['patterns'], $data['alerts'], $data['events']), 'Payload do diagnostico incompleto.');
    miauw_eval_assert(is_array($data['summary']['memorias'] ?? null), 'Resumo de memorias ausente.');
    miauw_eval_assert(is_array($data['summary']['padroes'] ?? null), 'Resumo de padroes ausente.');
    miauw_eval_assert(is_array($data['summary']['skills'] ?? null), 'Resumo de skills ausente no diagnostico.');
    miauw_eval_assert(is_array($data['summary']['agent_service'] ?? null), 'Resumo do servico agente ausente no diagnostico.');
    miauw_eval_assert(is_array($data['summary']['agent_runtime'] ?? null), 'Resumo do motor agente ausente no diagnostico.');
    miauw_eval_assert(is_array($data['summary']['tool_contracts'] ?? null), 'Resumo dos contratos de tools ausente no diagnostico.');
    miauw_eval_assert_no_forbidden(json_encode($data['summary'], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) ?: '', 'Resumo do diagnostico expos termo proibido.');
});

miauw_eval_add('modelo_rota_fast_smart_boss', static function (): void {
    miauw_eval_assert_same('fast', (string) miauw_model_route('oi miauby')['name'], 'Mensagem simples deve usar rota fast.');
    miauw_eval_assert_same('smart', (string) miauw_model_route('resumo financeiro do caixa hoje')['name'], 'Mensagem operacional deve usar rota smart.');
    miauw_eval_assert_same('boss', (string) miauw_model_route('diagnostico de risco e divergencia do financeiro')['name'], 'Mensagem de auditoria/risco deve usar rota boss.');
});

miauw_eval_add('intent_financeiro_lancamento', static function (): void {
    foreach (array('agendado', 'estornou', 'cancelado', 'pendente', 'em processamento', 'devolvido', 'vai cair amanhã') as $state) {
        miauw_eval_assert_same(null, miauw_skill_financeiro_command_from_message('pix cnpj 30 ' . $state), 'Pix sem crédito confirmado deve parar no fallback');
    }
    $command = miauw_skill_financeiro_command_from_message('lancar sangria R$ 30,00 responsavel Maria observacao troco do caixa');

    miauw_eval_assert(is_array($command), 'Comando financeiro nao foi detectado.');
    miauw_eval_assert_same('Sangria', (string) ($command['categoria'] ?? ''), 'Categoria financeira incorreta.');
    miauw_eval_assert(abs((float) ($command['valor'] ?? 0) - 30.0) < 0.001, 'Valor financeiro incorreto.');
    miauw_eval_assert_contains('Maria', (string) ($command['responsavel'] ?? ''), 'Responsavel financeiro nao detectado.');
});

miauw_eval_add('intent_sangria_precisa_valor', static function (): void {
    $missingValue = miauw_skill_financeiro_command_from_message('lancar sangria responsavel Maria');
    miauw_eval_assert($missingValue === null, 'Sangria sem valor nao pode virar escrita.');

    $command = miauw_skill_financeiro_command_from_message('sangria 30 Maria');
    miauw_eval_assert(is_array($command), 'Sangria com valor nao foi detectada.');
    miauw_eval_assert_same('Sangria', (string) ($command['categoria'] ?? ''), 'Categoria de sangria incorreta.');
    miauw_eval_assert(abs((float) ($command['valor'] ?? 0) - 30.0) < 0.001, 'Valor de sangria incorreto.');
});

miauw_eval_add('intent_gestao_conta_confirmada', static function (): void {
    miauw_eval_reset_action_state();
    $command = miauw_skill_gestao_command_from_message('gestao - Rogerio - 500 - geral');

    miauw_eval_assert(is_array($command), 'Comando da Gestao nao foi detectado.');
    miauw_eval_assert_same('Rogerio', (string) ($command['titulo'] ?? ''), 'Titulo da Gestao incorreto.');
    miauw_eval_assert(abs((float) ($command['valor'] ?? 0) - 500.0) < 0.001, 'Valor da Gestao incorreto.');
    miauw_eval_assert_same('geral', (string) ($command['categoria'] ?? ''), 'Categoria da Gestao incorreta.');
    miauw_eval_assert(miauw_tool_requires_confirmation('criar_conta_gestao'), 'Criar conta na Gestao precisa exigir confirmacao.');

    $compact = miauw_skill_gestao_command_from_message('gestao rogerio 500 geral');
    miauw_eval_assert(is_array($compact), 'Comando compacto da Gestao nao foi detectado.');
    miauw_eval_assert_same('rogerio', (string) ($compact['titulo'] ?? ''), 'Comando compacto da Gestao errou titulo.');
    miauw_eval_assert_same('geral', (string) ($compact['categoria'] ?? ''), 'Comando compacto da Gestao errou categoria.');

    $valueFirst = miauw_skill_gestao_command_from_message('gestao - 50 - Will - geral');
    miauw_eval_assert(is_array($valueFirst), 'Comando valor-titulo-categoria da Gestao nao foi detectado.');
    miauw_eval_assert_same('Will', (string) ($valueFirst['titulo'] ?? ''), 'Comando valor primeiro errou titulo.');
    miauw_eval_assert(abs((float) ($valueFirst['valor'] ?? 0) - 50.0) < 0.001, 'Comando valor primeiro errou valor.');
    miauw_eval_assert_same('geral', (string) ($valueFirst['categoria'] ?? ''), 'Comando valor primeiro errou categoria.');

    $valueAndName = miauw_skill_gestao_command_from_message('gestao - 50 - Will');
    miauw_eval_assert(is_array($valueAndName), 'Comando valor-nome da Gestao nao foi detectado.');
    miauw_eval_assert_same('Will', (string) ($valueAndName['titulo'] ?? ''), 'Comando valor-nome errou titulo.');
    miauw_eval_assert(abs((float) ($valueAndName['valor'] ?? 0) - 50.0) < 0.001, 'Comando valor-nome errou valor.');
    miauw_eval_assert_same('geral', (string) ($valueAndName['categoria'] ?? ''), 'Comando valor-nome precisa cair na categoria geral.');

    $nameAndValue = miauw_skill_gestao_command_from_message('gestao - Will - 50');
    miauw_eval_assert(is_array($nameAndValue), 'Comando nome-valor da Gestao nao foi detectado.');
    miauw_eval_assert_same('Will', (string) ($nameAndValue['titulo'] ?? ''), 'Comando nome-valor errou titulo.');
    miauw_eval_assert(abs((float) ($nameAndValue['valor'] ?? 0) - 50.0) < 0.001, 'Comando nome-valor errou valor.');
    miauw_eval_assert_same('geral', (string) ($nameAndValue['categoria'] ?? ''), 'Comando nome-valor precisa cair na categoria geral.');

    $compactNameValue = miauw_skill_gestao_command_from_message('gestao Will 50');
    miauw_eval_assert(is_array($compactNameValue), 'Comando compacto nome-valor da Gestao nao foi detectado.');
    miauw_eval_assert_same('Will', (string) ($compactNameValue['titulo'] ?? ''), 'Comando compacto nome-valor errou titulo.');
    miauw_eval_assert_same('geral', (string) ($compactNameValue['categoria'] ?? ''), 'Comando compacto nome-valor precisa cair na categoria geral.');

    $categoryFirst = miauw_skill_gestao_command_from_message('gestao - geral - Will - 50');
    miauw_eval_assert(is_array($categoryFirst), 'Comando categoria-nome-valor da Gestao nao foi detectado.');
    miauw_eval_assert_same('Will', (string) ($categoryFirst['titulo'] ?? ''), 'Comando categoria-nome-valor errou titulo.');
    miauw_eval_assert_same('geral', (string) ($categoryFirst['categoria'] ?? ''), 'Comando categoria-nome-valor errou categoria.');

    $moneyOnly = miauw_skill_gestao_command_from_message('gestao - 30 reais');
    miauw_eval_assert(is_array($moneyOnly), 'Comando so com valor da Gestao deve ser detectado para orientar.');
    miauw_eval_assert_same('', (string) ($moneyOnly['titulo'] ?? ''), 'Comando so com valor nao pode inventar titulo.');
    miauw_eval_assert_same('', (string) ($moneyOnly['categoria'] ?? ''), 'Comando so com valor nao pode usar moeda como categoria.');

    $missing = miauw_skill_gestao_command_from_message('gestao 500 geral');
    miauw_eval_assert(is_array($missing), 'Comando incompleto da Gestao deve ser detectado para pedir complemento.');
    miauw_eval_assert_same('', (string) ($missing['titulo'] ?? ''), 'Comando sem titulo nao pode inventar nome.');
    miauw_eval_assert_contains('nome/titulo', miauw_skill_gestao_missing_reply($missing), 'Gestao sem titulo precisa pedir titulo.');

    $reply = miauw_try_controlled_action('gestao - Rogerio - 500 - geral', 1, '', true);
    miauw_eval_assert(is_array($reply), 'Comando da Gestao precisa gerar resposta controlada.');
    miauw_eval_assert(is_array($reply['confirmation'] ?? null), 'Comando da Gestao precisa virar confirmacao, nao escrita direta.');
    miauw_eval_assert_same('criar_conta_gestao', (string) ($reply['confirmation']['tool'] ?? ''), 'Confirmacao da Gestao usou tool errada.');
    miauw_eval_reset_action_state();
});

miauw_eval_add('intent_gestao_pendente_nao_contamina_novo_prompt', static function (): void {
    miauw_eval_reset_action_state();
    miauw_trace_set_context(miauw_trace_new_id(), 0, 1, 0);

    $missing = miauw_try_controlled_action('gestao - 30 reais', 1, '', true);
    miauw_eval_assert(is_array($missing), 'Gestao incompleta precisa responder orientacao.');
    miauw_eval_assert(!isset($missing['confirmation']), 'Gestao incompleta nao pode pedir confirmacao.');
    miauw_eval_assert_contains('nome/titulo', (string) ($missing['text'] ?? ''), 'Gestao incompleta precisa pedir titulo.');
    miauw_eval_assert_contains('categoria', (string) ($missing['text'] ?? ''), 'Gestao incompleta precisa pedir categoria.');

    $reply = miauw_try_controlled_action('gestao - 50 - Will', 1, '', true);
    miauw_eval_assert(is_array($reply), 'Novo comando da Gestao precisa gerar resposta.');
    miauw_eval_assert(is_array($reply['confirmation'] ?? null), 'Novo comando completo precisa virar confirmacao.');
    $summary = (string) ($reply['confirmation']['summary'] ?? '');
    miauw_eval_assert_contains('Will', $summary, 'Novo comando deve usar o titulo atual.');
    miauw_eval_assert_contains('R$ 50,00', $summary, 'Novo comando deve usar o valor atual.');
    miauw_eval_assert_contains('categoria geral', $summary, 'Novo comando deve usar categoria atual.');
    miauw_eval_assert(strpos($summary, '30') === false, 'Novo comando nao pode herdar valor do prompt anterior.');

    miauw_eval_reset_action_state();
});

miauw_eval_add('fase6_dados_incompletos_pedem_contexto', static function (): void {
    miauw_eval_reset_action_state();
    miauw_trace_set_context(miauw_trace_new_id(), 0, 1, 0);

    $missingResponsible = miauw_try_controlled_action('sangria 30', 1, '', true);
    miauw_eval_assert(is_array($missingResponsible), 'Sangria sem responsavel precisa gerar pergunta, nao cair solta.');
    miauw_eval_assert(!isset($missingResponsible['confirmation']), 'Sangria sem responsavel nao pode pedir confirmacao nem gravar.');
    miauw_eval_assert_contains('responsavel', (string) ($missingResponsible['text'] ?? ''), 'Sangria sem responsavel precisa pedir responsavel.');

    miauw_eval_reset_action_state();
    $missingProduct = miauw_try_controlled_action('encomenda para Joao', 1, '', true);
    miauw_eval_assert(is_array($missingProduct), 'Encomenda sem produto precisa gerar pergunta.');
    miauw_eval_assert(!isset($missingProduct['confirmation']), 'Encomenda sem produto nao pode pedir confirmacao nem gravar.');
    miauw_eval_assert_contains('produto', (string) ($missingProduct['text'] ?? ''), 'Encomenda sem produto precisa pedir produto.');

    $emptyQuoteLookup = implode("\n", miauw_skill_cotacao_lookup(''));
    miauw_eval_assert(!miauw_skill_cotacao_matches_product('cotacao vitamina c', array('produto' => 'Vitamina D c/30')), 'Nao confundir a vitamina com a quantidade.');
    miauw_eval_assert(miauw_skill_cotacao_matches_product('cotacao vitamina c', array('produto' => 'Vitamina C 500 mg')), 'Preservar a vitamina consultada.');
    miauw_eval_assert(!miauw_skill_cotacao_matches_product('cotacao 7890000000001', array('ean' => '7890000000002')), 'Exigir o EAN solicitado.');
    miauw_eval_assert_contains('informe EAN, produto ou categoria', $emptyQuoteLookup, 'Busca de Cotacao sem produto precisa pedir termo de busca.');

    miauw_eval_reset_action_state();
});

miauw_eval_add('fase6_acoes_fortes_exigem_confirmacao_por_risco', static function (): void {
    $registry = miauw_skill_registry_public();

    foreach ($registry as $name => $meta) {
        $isHighRiskWrite = (string) ($meta['nivel'] ?? '') === 'escrita'
            && (string) ($meta['risco'] ?? '') === 'alto'
            && !empty($meta['local_action']);

        if ($isHighRiskWrite) {
            miauw_eval_assert(miauw_tool_requires_confirmation((string) $name), 'Acao forte sem confirmacao obrigatoria: ' . (string) $name);
        }
    }
});

miauw_eval_add('fase6_prompt_nao_inventa_dados', static function (): void {
    $prompt = miauw_system_prompt('');

    miauw_eval_assert_contains('NAO INVENTAR DADOS', $prompt, 'Prompt perdeu a regra de nao inventar dados.');
    miauw_eval_assert_contains('Nunca invente vendas reais', $prompt, 'Prompt precisa proibir inventar numeros reais.');
    miauw_eval_assert_contains('Miauby nao recebeu esse dado', $prompt, 'Prompt precisa ter resposta segura para dado ausente.');
    miauw_eval_assert_contains('Acoes fortes', $prompt, 'Prompt precisa lembrar confirmacao para acoes fortes.');
});

miauw_eval_add('xp_contexto_aura_miauby', static function (): void {
    miauw_ensure_schema();

    $status = miauw_agent_public_status();
    miauw_eval_assert(in_array('contexto_xp_aura', (array) ($status['features'] ?? array()), true), 'Status do Miauby precisa anunciar contexto XP/aura.');

    $knowledge = miauw_knowledge_for('como farmar aura no xp');
    miauw_eval_assert_contains('/xp/', $knowledge, 'Conhecimento do XP precisa apontar a rota.');
    miauw_eval_assert_contains('2.500 XP', $knowledge, 'Conhecimento do XP precisa preservar regra de conversao.');
    miauw_eval_assert_contains('farmar aura', $knowledge, 'Conhecimento do XP precisa preservar linguagem de aura.');

    $prompt = miauw_system_prompt($knowledge);
    miauw_eval_assert_contains('XP E FARMAR AURA', $prompt, 'Prompt precisa ter secao operacional do XP.');
    miauw_eval_assert_contains('Nao invente ranking', $prompt, 'Prompt precisa impedir placar inventado no XP.');
    miauw_eval_assert_contains('farmar aura', $prompt, 'Prompt precisa permitir a linguagem de aura no XP.');

    $route = miauw_agent_style_route('como farmar aura no xp');
    miauw_eval_assert_same('operational', (string) ($route['intent'] ?? ''), 'Pergunta de XP precisa ser tratada como operacional.');

    $context = miauw_agent_style_context_export('como farmar aura no xp', 1);
    $contextJson = json_encode($context, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) ?: '';
    miauw_eval_assert_contains('contexto XP', $contextJson, 'Contexto de estilo precisa levar XP ao agente Node.');
    miauw_eval_assert_contains('30.000 XP', $contextJson, 'Contexto Node precisa saber o primeiro marco do XP.');

    $contract = miauw_agent_personality_contract();
    $contractJson = json_encode($contract, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) ?: '';
    miauw_eval_assert_contains('farmar aura', $contractJson, 'Contrato de personalidade precisa citar farmar aura.');
});

miauw_eval_add('intent_tarefa_criacao', static function (): void {
    $command = miauw_skill_tarefa_command_from_message('criar tarefa alta conferir fechamento - revisar divergencia de pix');

    miauw_eval_assert(is_array($command), 'Comando de tarefa nao foi detectado.');
    miauw_eval_assert_same('alta', (string) ($command['prioridade'] ?? ''), 'Prioridade da tarefa incorreta.');
    miauw_eval_assert_same('conferir fechamento', (string) ($command['titulo'] ?? ''), 'Titulo da tarefa incorreto.');
    miauw_eval_assert_contains('divergencia', (string) ($command['descricao'] ?? ''), 'Descricao da tarefa nao preservada.');
    miauw_eval_assert(miauw_skill_tarefa_command_from_message('como criar tarefa no sistema?') === null, 'Pergunta sobre tarefa nao deve virar escrita.');
});

miauw_eval_add('consulta_encomendas_formatacao', static function (): void {
    $response = array(
        'total' => 1,
        'filters' => array('scope' => 'active', 'label' => 'losartana maria'),
    );
    $items = array(array(
        'produto' => 'Losartana 50mg',
        'quantidade' => '2 caixas',
        'ean' => '7890000000000',
        'cliente' => 'Maria Silva',
        'telefone' => '(44) 99848-9494',
        'endereco' => 'Rua Curitiba 2222',
        'previsao' => 'Entregar amanha depois das 18',
        'status' => 'pendente',
        'detalhes' => 'Encomenda | Urgente | Maria Silva | (44) 99848-9494 | Rua Curitiba 2222',
        'createdAtBr' => '22/08/2026 14:30',
    ));
    $text = miauw_structured_encomendas_text($response, $items);
    miauw_eval_assert_contains('Encontrei 1 encomenda na Cotacao', $text, 'Consulta nao informou a contagem no titulo.');
    miauw_eval_assert_contains('Losartana 50mg', $text, 'Consulta perdeu o produto principal.');
    miauw_eval_assert_contains('Cliente: Maria Silva', $text, 'Consulta perdeu o cliente.');
    miauw_eval_assert_contains('Telefone: (44) 99848-9494', $text, 'Consulta perdeu o telefone.');
    miauw_eval_assert_contains('Endereco: Rua Curitiba 2222', $text, 'Consulta perdeu o endereco.');
    miauw_eval_assert_contains('Status: pendente', $text, 'Consulta perdeu o status.');
    miauw_eval_assert_contains('Detalhes: Encomenda | Urgente', $text, 'Consulta resumiu demais a categoria.');

    $empty = miauw_structured_encomendas_text($response, array());
    miauw_eval_assert_contains('losartana maria', $empty, 'Resposta vazia nao explicou o filtro consultado.');
});

miauw_eval_add('intent_cotacao_encomenda', static function (): void {
    $cases = array(
        array('Miauby encomenda losartana 50 Maria 44 4984894', 'Losartana 50', 'Maria', '44 4984894'),
        array('Miauby losartana 50 encomenda Maria 44 4984894', 'Losartana 50', 'Maria', '44 4984894'),
        array('Miauby Maria encomenda losartana 50 44 4984894', 'Losartana 50', 'Maria', '44 4984894'),
        array('Miauby encomenda Maria Clara losartana 50mg 44 99848-9494', 'Losartana 50mg', 'Maria Clara', '44 99848-9494'),
        array('Miauby cliente Joao pediu amoxicilina 500mg 44998489494', 'Amoxicilina 500mg', 'Joao', '44998489494'),
        array('Miauby encomenda dipirona gotas 20ml Ana', 'Dipirona gotas 20ml', 'Ana', ''),
        array('Miauby encomenda Bepantol', 'Bepantol', '', ''),
        array('Miauby Bepantol encomenda', 'Bepantol', '', ''),
        array('Miauby reserva para Maria Bepantol', 'Bepantol', 'Maria', ''),
        array('Miauby reservar losartana 50 para Maria 44 4984894', 'Losartana 50', 'Maria', '44 4984894'),
        array('Miauby separar losartana 50 para Maria', 'Losartana 50', 'Maria', ''),
        array('Miauby encomenda Maria Losartana 50mg', 'Losartana 50mg', 'Maria', ''),
        array('Miauby Maria quer losartana 50 de encomenda', 'Losartana 50', 'Maria', ''),
        array('Miauby botar encomenda losartana 50mg Maria', 'Losartana 50mg', 'Maria', ''),
        array('Miauby encomenda losartana 50mg atendente Maria', 'Losartana 50mg', 'Maria', ''),
    );

    foreach ($cases as $case) {
        $command = miauw_skill_cotacao_encomenda_command_from_message((string) $case[0]);
        miauw_eval_assert(is_array($command), 'Comando de encomenda nao detectado: ' . (string) $case[0]);
        miauw_eval_assert_same(miauw_skill_normalized((string) $case[1]), miauw_skill_normalized((string) ($command['produto'] ?? '')), 'Produto incorreto: ' . (string) $case[0]);
        miauw_eval_assert_same(miauw_skill_normalized((string) $case[2]), miauw_skill_normalized((string) ($command['responsavel'] ?? '')), 'Cliente incorreto: ' . (string) $case[0]);
        miauw_eval_assert_same(preg_replace('/\D+/', '', (string) $case[3]), preg_replace('/\D+/', '', (string) ($command['telefone'] ?? '')), 'Telefone incorreto: ' . (string) $case[0]);
    }

    $natural = miauw_skill_cotacao_encomenda_command_from_message('Miauby coloca losartana 50mg de encomenda para Maria buscar sexta');
    miauw_eval_assert(is_array($natural), 'Frase natural de encomenda nao foi detectada.');
    miauw_eval_assert_same('losartana 50mg', miauw_skill_normalized((string) ($natural['produto'] ?? '')), 'Produto natural incorreto.');
    miauw_eval_assert_same('maria', miauw_skill_normalized((string) ($natural['responsavel'] ?? '')), 'Cliente natural incorreto.');
    miauw_eval_assert_contains('buscar sexta', miauw_skill_normalized((string) ($natural['categoria_extra'] ?? '')), 'Informacao extra nao foi preservada.');

    $withPrice = miauw_skill_cotacao_encomenda_command_from_message('Miauby encomenda losartana 50mg 20 reais');
    miauw_eval_assert(is_array($withPrice), 'Encomenda com valor contextual nao foi detectada.');
    miauw_eval_assert_same('losartana 50mg', miauw_skill_normalized((string) ($withPrice['produto'] ?? '')), 'Valor contextual contaminou o produto.');
    miauw_eval_assert_same('', miauw_skill_normalized((string) ($withPrice['responsavel'] ?? '')), 'Valor contextual virou cliente.');
    miauw_eval_assert_contains('20 reais', miauw_skill_normalized((string) ($withPrice['categoria_extra'] ?? '')), 'Valor contextual nao foi preservado nas informacoes extras.');

    $ambiguous = miauw_skill_cotacao_encomenda_command_from_message('Miauby encomenda Maria');
    miauw_eval_assert(is_array($ambiguous), 'Encomenda ambigua deve ser reconhecida para pedir o produto.');
    miauw_eval_assert_same('', (string) ($ambiguous['produto'] ?? ''), 'Maria nao pode ser gravada como produto em frase ambigua.');
    miauw_eval_assert_same('maria', miauw_skill_normalized((string) ($ambiguous['responsavel'] ?? '')), 'Cliente da frase ambigua nao foi preservado.');

    $ambiguousWithConnector = miauw_skill_cotacao_encomenda_command_from_message('Miauby encomenda para Joao');
    miauw_eval_assert(is_array($ambiguousWithConnector), 'Encomenda ambigua com conectivo deve pedir o produto.');
    miauw_eval_assert_same('', (string) ($ambiguousWithConnector['produto'] ?? ''), 'Joao nao pode ser gravado como produto apos o conectivo para.');
    miauw_eval_assert_same('joao', miauw_skill_normalized((string) ($ambiguousWithConnector['responsavel'] ?? '')), 'Cliente apos o conectivo para nao foi preservado.');
    miauw_eval_assert(miauw_skill_cotacao_encomenda_command_from_message('Miauby ver encomenda recente') === null, 'Consulta de encomenda nao pode virar escrita no fallback PHP.');
    miauw_eval_assert(miauw_skill_cotacao_encomenda_command_from_message('Miauby Joao pediu para abrir o financeiro') === null, 'Pedido generico nao pode virar encomenda.');
    miauw_eval_assert(miauw_skill_cotacao_encomenda_command_from_message('Miauby separar dinheiro para o caixa') === null, 'Separacao financeira nao pode virar encomenda.');
    miauw_eval_assert(miauw_skill_cotacao_encomenda_command_from_message('Miauby Maria quer saber o preco da losartana') === null, 'Pergunta de preco nao pode virar encomenda.');
    miauw_eval_assert(miauw_skill_cotacao_encomenda_command_from_message('Miauby pedido para cancelar 123') === null, 'Acao sobre pedido nao pode virar encomenda.');
});

miauw_eval_add('intent_cotacao_encomenda_contexto_completo', static function (): void {
    $addressCases = array(
        array('Miauby encomenda losartana 50 Maria 44 2343432 Rua Curitiba 2222', 'Losartana 50', 'Maria', '44 2343432', 'Rua Curitiba 2222'),
        array('Miauby Maria Rua Curitiba 2222 encomenda losartana 50 44 2343432', 'Losartana 50', 'Maria', '44 2343432', 'Rua Curitiba 2222'),
        array('Miauby losartana 50 encomenda Rua Curitiba 2222 Maria 44 2343432', 'Losartana 50', 'Maria', '44 2343432', 'Rua Curitiba 2222'),
        array('Miauby Rua Curitiba 2222 Maria encomenda losartana 50', 'Losartana 50', 'Maria', '', 'Rua Curitiba 2222'),
        array('Miauby encomenda losartana 50 Maria Curitiba 2222', 'Losartana 50', 'Maria', '', 'Curitiba 2222'),
        array('Miauby encomenda losartana 50 Maria Av Brasil 450', 'Losartana 50', 'Maria', '', 'Av Brasil 450'),
        array('Miauby encomenda losartana 50 Maria Rua Parana nº 120', 'Losartana 50', 'Maria', '', 'Rua Parana nº 120'),
        array('Miauby encomenda losartana 50 Maria Rua das Flores 88 casa 2', 'Losartana 50', 'Maria', '', 'Rua das Flores 88 casa 2'),
        array('Miauby encomenda losartana 50 Maria Rua Curitiba 2222 apartamento 4 bloco B', 'Losartana 50', 'Maria', '', 'Rua Curitiba 2222 apartamento 4 bloco B'),
    );

    foreach ($addressCases as $case) {
        $command = miauw_skill_cotacao_encomenda_command_from_message((string) $case[0]);
        miauw_eval_assert(is_array($command), 'Encomenda com endereco nao detectada: ' . (string) $case[0]);
        miauw_eval_assert_same(miauw_skill_normalized((string) $case[1]), miauw_skill_normalized((string) ($command['produto'] ?? '')), 'Endereco contaminou produto: ' . (string) $case[0]);
        miauw_eval_assert_same(miauw_skill_normalized((string) $case[2]), miauw_skill_normalized((string) ($command['responsavel'] ?? '')), 'Cliente incorreto com endereco: ' . (string) $case[0]);
        miauw_eval_assert_same(preg_replace('/\D+/', '', (string) $case[3]), preg_replace('/\D+/', '', (string) ($command['telefone'] ?? '')), 'Telefone incorreto com endereco: ' . (string) $case[0]);
        miauw_eval_assert_same(miauw_skill_normalized((string) $case[4]), miauw_skill_normalized((string) ($command['endereco'] ?? '')), 'Endereco incorreto: ' . (string) $case[0]);
        miauw_eval_assert_contains(miauw_skill_normalized((string) $case[4]), miauw_skill_normalized((string) ($command['categoria_extra'] ?? '')), 'Endereco nao foi preservado na categoria: ' . (string) $case[0]);
    }

    $complete = miauw_skill_cotacao_encomenda_command_from_message(
        'Miauby encomenda urgente 2 caixas losartana 50mg 30cp EMS para Maria 44 99848-9494 Rua Curitiba 2222 entregar amanha depois das 18 perto da igreja ligar antes'
    );
    miauw_eval_assert(is_array($complete), 'Encomenda completa nao foi detectada.');
    miauw_eval_assert_same('losartana 50mg 30cp ems', miauw_skill_normalized((string) ($complete['produto'] ?? '')), 'Produto, apresentacao e marca nao foram preservados.');
    miauw_eval_assert_same('2 caixas', miauw_skill_normalized((string) ($complete['quantidade'] ?? '')), 'Quantidade encomendada incorreta.');
    miauw_eval_assert_same('maria', miauw_skill_normalized((string) ($complete['responsavel'] ?? '')), 'Cliente da encomenda completa incorreto.');
    miauw_eval_assert_same('44998489494', preg_replace('/\D+/', '', (string) ($complete['telefone'] ?? '')), 'Telefone da encomenda completa incorreto.');
    miauw_eval_assert_same('rua curitiba 2222', miauw_skill_normalized((string) ($complete['endereco'] ?? '')), 'Endereco da encomenda completa incorreto.');
    miauw_eval_assert_same('entrega', miauw_skill_normalized((string) ($complete['tipo_entrega'] ?? '')), 'Tipo de entrega incorreto.');
    miauw_eval_assert_same('amanha', miauw_skill_normalized((string) ($complete['data_encomenda'] ?? '')), 'Data contextual incorreta.');
    miauw_eval_assert_same('depois das 18', miauw_skill_normalized((string) ($complete['horario'] ?? '')), 'Horario contextual incorreto.');
    miauw_eval_assert_same('urgente', miauw_skill_normalized((string) ($complete['prioridade'] ?? '')), 'Prioridade da encomenda incorreta.');
    miauw_eval_assert_contains('perto da igreja', miauw_skill_normalized((string) ($complete['referencia'] ?? '')), 'Referencia nao foi preservada.');
    miauw_eval_assert_contains('ligar antes', miauw_skill_normalized((string) ($complete['observacao_livre'] ?? '')), 'Observacao livre nao foi preservada.');

    $pickup = miauw_skill_cotacao_encomenda_command_from_message('Miauby encomenda Bepantol Derma 30g Maria vai buscar amanha de manha');
    miauw_eval_assert(is_array($pickup), 'Encomenda para retirada nao foi detectada.');
    miauw_eval_assert_same('bepantol derma 30g', miauw_skill_normalized((string) ($pickup['produto'] ?? '')), 'Produto de marca foi separado incorretamente.');
    miauw_eval_assert_same('retirada', miauw_skill_normalized((string) ($pickup['tipo_entrega'] ?? '')), 'Retirada nao foi reconhecida.');
    miauw_eval_assert_same('amanha', miauw_skill_normalized((string) ($pickup['data_encomenda'] ?? '')), 'Data da retirada incorreta.');
    miauw_eval_assert_same('de manha', miauw_skill_normalized((string) ($pickup['horario'] ?? '')), 'Periodo da retirada incorreto.');

    $noPhone = miauw_skill_cotacao_encomenda_command_from_message('Miauby encomenda losartana 50 Maria Rua Curitiba 2222');
    miauw_eval_assert_same('', (string) ($noPhone['telefone'] ?? ''), 'Numero do endereco nao pode virar telefone.');

    $phoneOnly = miauw_skill_cotacao_encomenda_command_from_message('Miauby encomenda losartana 50 44 99848-9494');
    miauw_eval_assert_same('losartana 50', miauw_skill_normalized((string) ($phoneOnly['produto'] ?? '')), 'Produto com cliente apenas por telefone incorreto.');
    miauw_eval_assert_same('', miauw_skill_normalized((string) ($phoneOnly['responsavel'] ?? '')), 'Telefone nao pode virar cliente.');

    $recipient = miauw_skill_cotacao_encomenda_command_from_message('Miauby Maria pediu losartana 50 mas entregar para Joao');
    miauw_eval_assert_same('maria', miauw_skill_normalized((string) ($recipient['responsavel'] ?? '')), 'Destinatario substituiu o cliente original.');
    miauw_eval_assert_contains('entregar para joao', miauw_skill_normalized((string) ($recipient['observacao_livre'] ?? '')), 'Destinatario nao foi preservado como observacao.');

    $freeNotes = miauw_skill_cotacao_encomenda_command_from_message('Miauby encomenda dipirona Medley Maria avisar no whatsapp nao substituir cliente tem receita');
    miauw_eval_assert_same('dipirona medley', miauw_skill_normalized((string) ($freeNotes['produto'] ?? '')), 'Marca Medley nao ficou no produto.');
    miauw_eval_assert_contains('avisar no whatsapp', miauw_skill_normalized((string) ($freeNotes['observacao_livre'] ?? '')), 'Aviso por WhatsApp foi descartado.');
    miauw_eval_assert_contains('nao substituir', miauw_skill_normalized((string) ($freeNotes['observacao_livre'] ?? '')), 'Preferencia de substituicao foi descartada.');
    miauw_eval_assert_contains('cliente tem receita', miauw_skill_normalized((string) ($freeNotes['observacao_livre'] ?? '')), 'Informacao de receita foi descartada.');

    $referenceCases = array(
        array('Miauby encomenda dipirona 500mg Maria bairro Centro', 'bairro centro'),
        array('Miauby encomenda dipirona 500mg Maria Jardim Italia', 'jardim italia'),
        array('Miauby encomenda dipirona 500mg Maria ao lado da padaria', 'ao lado da padaria'),
        array('Miauby encomenda dipirona 500mg Maria em frente ao posto', 'em frente ao posto'),
        array('Miauby encomenda dipirona 500mg Maria casa azul', 'casa azul'),
        array('Miauby encomenda dipirona 500mg Maria portao preto', 'portao preto'),
        array('Miauby encomenda dipirona 500mg Maria proximo da escola', 'proximo da escola'),
        array('Miauby encomenda dipirona 500mg Maria fundos', 'fundos'),
    );
    foreach ($referenceCases as $case) {
        $command = miauw_skill_cotacao_encomenda_command_from_message((string) $case[0]);
        miauw_eval_assert_same((string) $case[1], miauw_skill_normalized((string) ($command['referencia'] ?? '')), 'Referencia contextual incorreta: ' . (string) $case[0]);
        miauw_eval_assert_same('dipirona 500mg', miauw_skill_normalized((string) ($command['produto'] ?? '')), 'Referencia contaminou produto: ' . (string) $case[0]);
        miauw_eval_assert_same('maria', miauw_skill_normalized((string) ($command['responsavel'] ?? '')), 'Referencia contaminou cliente: ' . (string) $case[0]);
    }

    $scheduledPickup = miauw_skill_cotacao_encomenda_command_from_message('Miauby encomenda dipirona 500mg Maria retirar sexta as 17h');
    miauw_eval_assert_same('retirada', miauw_skill_normalized((string) ($scheduledPickup['tipo_entrega'] ?? '')), 'Retirada agendada nao foi reconhecida.');
    miauw_eval_assert_same('sexta', miauw_skill_normalized((string) ($scheduledPickup['data_encomenda'] ?? '')), 'Dia da retirada nao foi preservado.');
    miauw_eval_assert_same('as 17h', miauw_skill_normalized((string) ($scheduledPickup['horario'] ?? '')), 'Horario da retirada nao foi preservado.');

    $deliveryPeriod = miauw_skill_cotacao_encomenda_command_from_message('Miauby encomenda dipirona 500mg Maria manda entregar hoje a tarde');
    miauw_eval_assert_same('entrega', miauw_skill_normalized((string) ($deliveryPeriod['tipo_entrega'] ?? '')), 'Entrega natural nao foi reconhecida.');
    miauw_eval_assert_same('hoje', miauw_skill_normalized((string) ($deliveryPeriod['data_encomenda'] ?? '')), 'Data da entrega natural incorreta.');
    miauw_eval_assert_same('a tarde', miauw_skill_normalized((string) ($deliveryPeriod['horario'] ?? '')), 'Periodo da entrega natural incorreto.');

    $wordQuantity = miauw_skill_cotacao_encomenda_command_from_message('Miauby encomenda tres unidades dipirona 500mg Neo Quimica para Maria');
    miauw_eval_assert_same('3 unidades', miauw_skill_normalized((string) ($wordQuantity['quantidade'] ?? '')), 'Quantidade por extenso nao foi normalizada.');
    miauw_eval_assert_same('dipirona 500mg neo quimica', miauw_skill_normalized((string) ($wordQuantity['produto'] ?? '')), 'Marca composta nao ficou no produto.');
    $presentationOnly = miauw_skill_cotacao_encomenda_command_from_message('Miauby encomenda dipirona 500mg 30cp Maria');
    miauw_eval_assert_same('', miauw_skill_normalized((string) ($presentationOnly['quantidade'] ?? '')), 'Apresentacao 30cp virou quantidade da encomenda.');
    miauw_eval_assert_same('dipirona 500mg 30cp', miauw_skill_normalized((string) ($presentationOnly['produto'] ?? '')), 'Apresentacao 30cp saiu do produto.');

    $realOrder = miauw_skill_cotacao_encomenda_command_from_message('Miauby encomenda alienação 1000 30cp leo valor 57');
    miauw_eval_assert_same('alienacao 1000 30cp', miauw_skill_normalized((string) ($realOrder['produto'] ?? '')), 'Frase real contaminou o produto da encomenda.');
    miauw_eval_assert_same('leo', miauw_skill_normalized((string) ($realOrder['responsavel'] ?? '')), 'Frase real nao separou o cliente.');
    miauw_eval_assert_same('valor 57', miauw_skill_normalized((string) ($realOrder['observacao_livre'] ?? '')), 'Frase real nao separou a observacao de valor.');
    miauw_eval_assert_same('encomenda | leo | valor 57', miauw_skill_normalized((string) ($realOrder['categoria'] ?? '')), 'Categoria da frase real nao preservou cliente e observacao.');
    $realOrderSummary = miauw_skill_normalized(miauw_confirmation_summary('criar_encomenda_cotacao', $realOrder));
    miauw_eval_assert_same(1, substr_count($realOrderSummary, 'leo'), 'Confirmacao repetiu o nome do cliente dentro da observacao.');

    $deliveryNote = miauw_skill_cotacao_encomenda_command_from_message('Miauby encomenda amoxicilina 500mg Maria nao entregar antes das 18h falar com a filha');
    miauw_eval_assert_contains('nao entregar antes das 18h', miauw_skill_normalized((string) ($deliveryNote['observacao_livre'] ?? '')), 'Restricao de horario foi descartada.');
    miauw_eval_assert_contains('falar com a filha', miauw_skill_normalized((string) ($deliveryNote['observacao_livre'] ?? '')), 'Pessoa de contato foi descartada.');

    $freeOrderCases = array(
        'Miauby encomenda losartana 50 Maria 44 99848-9494',
        'Miauby losartana 50 encomenda Maria 44 99848-9494',
        'Miauby Maria encomenda losartana 50 44 99848-9494',
        'Miauby Maria 44 99848-9494 losartana 50 encomenda',
        'Miauby 44 99848-9494 Maria losartana 50 encomenda',
    );
    foreach ($freeOrderCases as $message) {
        $command = miauw_skill_cotacao_encomenda_command_from_message($message);
        miauw_eval_assert_same('losartana 50', miauw_skill_normalized((string) ($command['produto'] ?? '')), 'Ordem livre contaminou o produto: ' . $message);
        miauw_eval_assert_same('maria', miauw_skill_normalized((string) ($command['responsavel'] ?? '')), 'Ordem livre perdeu o cliente: ' . $message);
        miauw_eval_assert_same('44998489494', preg_replace('/\D+/', '', (string) ($command['telefone'] ?? '')), 'Ordem livre perdeu o telefone: ' . $message);
    }

    $productCases = array(
        array('Miauby encomenda Losartana 50', 'losartana 50'),
        array('Miauby encomenda Losartana 50mg', 'losartana 50mg'),
        array('Miauby encomenda Metformina 850', 'metformina 850'),
        array('Miauby encomenda Amoxicilina 500mg', 'amoxicilina 500mg'),
        array('Miauby encomenda Dipirona gotas 20ml', 'dipirona gotas 20ml'),
        array('Miauby encomenda Nimesulida 100mg 12cp', 'nimesulida 100mg 12cp'),
        array('Miauby encomenda Bepantol Derma 30g', 'bepantol derma 30g'),
        array('Miauby encomenda Fralda Pampers G 36 unidades', 'fralda pampers g 36 unidades'),
        array('Miauby encomenda Nebulizador G-Tech', 'nebulizador g-tech'),
        array('Miauby encomenda Losartana 50 EMS', 'losartana 50 ems'),
    );
    foreach ($productCases as $case) {
        $command = miauw_skill_cotacao_encomenda_command_from_message((string) $case[0]);
        miauw_eval_assert_same((string) $case[1], miauw_skill_normalized((string) ($command['produto'] ?? '')), 'Identidade do item incorreta: ' . (string) $case[0]);
    }

    $synonymCases = array(
        'Miauby Maria pediu losartana 50 e vai buscar amanha',
        'Miauby pedido do cliente Maria losartana 50',
        'Miauby pedido para Maria losartana 50',
        'Miauby guardar losartana 50 para Maria',
        'Miauby deixar separado losartana 50 para Maria',
        'Miauby cliente Maria quer losartana 50',
    );
    foreach ($synonymCases as $message) {
        $command = miauw_skill_cotacao_encomenda_command_from_message($message);
        miauw_eval_assert(is_array($command), 'Sinonimo de encomenda nao reconhecido: ' . $message);
        miauw_eval_assert_same('losartana 50', miauw_skill_normalized((string) ($command['produto'] ?? '')), 'Sinonimo perdeu o produto: ' . $message);
    }

    $brandPreference = miauw_skill_cotacao_encomenda_command_from_message('Miauby encomenda losartana 50 para Maria preferencia por EMS cliente aceita similar');
    miauw_eval_assert_same('losartana 50', miauw_skill_normalized((string) ($brandPreference['produto'] ?? '')), 'Preferencia de marca contaminou o produto.');
    miauw_eval_assert_contains('preferencia por ems', miauw_skill_normalized((string) ($brandPreference['categoria'] ?? '')), 'Preferencia de marca nao foi preservada na categoria.');
    miauw_eval_assert_contains('cliente aceita similar', miauw_skill_normalized((string) ($brandPreference['categoria'] ?? '')), 'Aceite de similar nao foi preservado na categoria.');

    $freeRemainder = miauw_skill_cotacao_encomenda_command_from_message('Miauby encomenda losartana 50 para Maria receita controlada sem generico');
    miauw_eval_assert_same('maria', miauw_skill_normalized((string) ($freeRemainder['responsavel'] ?? '')), 'Observacao livre contaminou o nome do cliente.');
    miauw_eval_assert_contains('receita controlada sem generico', miauw_skill_normalized((string) ($freeRemainder['categoria'] ?? '')), 'Observacao livre restante nao foi preservada na categoria.');

    $structured = miauw_skill_cotacao_encomenda_command_from_message(
        'Miauby encomenda urgente 2 caixas losartana 50 EMS para Maria 44 99848-9494 Rua Curitiba 2222 entregar amanha depois das 18 perto da igreja ligar antes'
    );
    miauw_eval_assert_same('losartana 50 ems', miauw_skill_normalized((string) ($structured['produto'] ?? '')), 'Produto final estruturado incorreto.');
    miauw_eval_assert_same(
        'encomenda | urgente | 2 caixas | maria | 44 99848-9494 | rua curitiba 2222 | entregar amanha depois das 18 | perto da igreja | ligar antes',
        miauw_skill_normalized((string) ($structured['categoria'] ?? '')),
        'Categoria final nao preservou todos os dados na ordem operacional.'
    );
});

miauw_eval_add('intent_cotacao_urgente', static function (): void {
    $command = miauw_skill_cotacao_urgente_command_from_message('dipirona gotas esta em falta na loja');

    miauw_eval_assert(is_array($command), 'Comando de urgente nao foi detectado.');
    miauw_eval_assert_same('dipirona gotas', (string) ($command['produto'] ?? ''), 'Produto urgente incorreto.');
    miauw_eval_assert(miauw_skill_cotacao_urgente_command_from_message('como vejo produto urgente?') === null, 'Pergunta sobre urgente nao deve virar escrita.');
});

miauw_eval_add('tool_codigos_contrato', static function (): void {
    miauw_eval_assert(function_exists('miauw_skill_codigos_lookup'), 'Lookup de codigos nao existe.');
    miauw_eval_assert(function_exists('miauw_skill_codigos_summary'), 'Resumo de codigos nao existe.');

    $registry = miauw_skill_registry_public();
    miauw_eval_assert(!empty($registry['buscar_codigo_comissao']['openai_tool']), 'Buscar codigo deve estar disponivel como tool.');
    miauw_eval_assert(!empty($registry['resumo_codigos']['openai_tool']), 'Resumo de codigos deve estar disponivel como tool.');
});

miauw_eval_add('fase5_confirmacao_acao_forte', static function (): void {
    miauw_ensure_schema();
    miauw_eval_reset_action_state();
    miauw_trace_set_context(miauw_trace_new_id(), 0, 1, 0);

    $reply = miauw_confirmation_request_reply('registrar_sangria', array(
        'categoria' => 'Sangria',
        'valor' => 30.0,
        'responsavel' => 'Maria',
        'observacao' => 'eval sem escrita real',
        'data' => date('Y-m-d'),
    ), 1);

    miauw_eval_assert(is_array($reply['confirmation'] ?? null), 'Confirmacao nao retornou payload para o widget.');
    miauw_eval_assert_contains('confirma', (string) ($reply['text'] ?? ''), 'Resposta de acao forte precisa pedir confirmacao.');
    miauw_eval_assert(is_array($_SESSION['miauw_pending_confirm_action'] ?? null), 'Acao forte nao ficou pendente na sessao.');

    $cancel = miauw_try_controlled_action('cancelar ' . (string) $reply['confirmation']['id'], 1);
    miauw_eval_assert(is_array($cancel), 'Cancelamento da confirmacao nao gerou resposta.');
    miauw_eval_assert_contains('Cancelado', (string) ($cancel['text'] ?? ''), 'Cancelamento deve ser claro.');
    miauw_eval_assert(!isset($_SESSION['miauw_pending_confirm_action']), 'Cancelamento deve limpar a acao pendente.');

    miauw_trace_set_context(miauw_trace_new_id(), 0, 1, 0);
    $parsed = miauw_try_controlled_action('sangria 30 Maria', 1, '', true);
    miauw_eval_assert(is_array($parsed), 'Intent real de sangria deveria ser capturada localmente.');
    miauw_eval_assert(is_array($parsed['confirmation'] ?? null), 'Intent real de sangria precisa virar confirmacao, nao escrita direta.');
    $parsedCancel = miauw_try_controlled_action('cancelar ' . (string) $parsed['confirmation']['id'], 1);
    miauw_eval_assert(is_array($parsedCancel), 'Cancelamento da intent real nao respondeu.');
    miauw_eval_assert(!isset($_SESSION['miauw_pending_confirm_action']), 'Cancelamento da intent real deve limpar pendencia.');
    miauw_eval_reset_action_state();
});

miauw_eval_add('frontend_confirmacao_finaliza_card', static function (): void {
    $script = file_get_contents(__DIR__ . '/app.js');
    miauw_eval_assert(is_string($script) && $script !== '', 'Frontend do Miauby nao foi carregado para validar confirmacao.');
    miauw_eval_assert_contains('const settleConfirmationCard =', $script, 'Frontend precisa finalizar visualmente o card de confirmacao.');
    miauw_eval_assert_contains('const confirmationRequest = await sendMessage', $script, 'Clique de confirmacao precisa aguardar a resposta real do servidor.');
    miauw_eval_assert_contains("settleConfirmationCard(card, 'confirmed')", $script, 'Sucesso precisa trocar Confirmando por Acao confirmada.');
    miauw_eval_assert_contains("settleConfirmationCard(card, 'cancelled')", $script, 'Cancelamento precisa encerrar visualmente o card.');
    miauw_eval_assert_contains("settleConfirmationCard(card, 'failed')", $script, 'Falha precisa encerrar visualmente o card sem fingir sucesso.');
});

miauw_eval_add('confirmacao_financeira_tem_idempotencia_propria', static function (): void {
    miauw_eval_reset_action_state();
    $command = array(
        'categoria' => 'Sangria',
        'valor' => 1.0,
        'responsavel' => 'Operador teste',
        'observacao' => 'eval sem escrita real',
        'data' => date('Y-m-d'),
    );

    $first = miauw_confirmation_request_reply('registrar_sangria', $command, 1);
    $firstPending = $_SESSION['miauw_pending_confirm_action'] ?? null;
    miauw_eval_assert(is_array($firstPending), 'Primeira confirmacao financeira nao ficou pendente.');
    $firstKey = (string) (($firstPending['command']['idempotency_key'] ?? ''));
    miauw_eval_assert_contains('miauby-confirmation:' . (string) $first['confirmation']['id'], $firstKey, 'Idempotencia precisa acompanhar a confirmacao unica.');
    miauw_try_controlled_action('cancelar ' . (string) $first['confirmation']['id'], 1);

    $second = miauw_confirmation_request_reply('registrar_sangria', $command, 1);
    $secondPending = $_SESSION['miauw_pending_confirm_action'] ?? null;
    miauw_eval_assert(is_array($secondPending), 'Segunda confirmacao financeira nao ficou pendente.');
    $secondKey = (string) (($secondPending['command']['idempotency_key'] ?? ''));
    miauw_eval_assert($firstKey !== $secondKey, 'Duas acoes legitimas iguais nao podem compartilhar a mesma idempotencia.');
    miauw_try_controlled_action('cancelar ' . (string) $second['confirmation']['id'], 1);
    miauw_eval_reset_action_state();
});

miauw_eval_add('confirmacao_cotacao_tem_idempotencia_propria', static function (): void {
    foreach (array('criar_cotacao_urgente', 'criar_cotacao_rapida') as $tool) {
        miauw_eval_reset_action_state();
        $command = array('produto' => 'Teste', 'fornecedor' => 'Teste', 'itens' => array(array('produto' => 'Teste')));
        $first = miauw_queue_confirmation($tool, $command, 'Eval sem escrita real', 1);
        $pending = $_SESSION['miauw_pending_confirm_action'] ?? array();
        $firstKey = (string) ($pending['command']['idempotency_key'] ?? '');
        miauw_eval_assert_contains('miauby-confirmation:' . (string) $first['id'], $firstKey, 'A chave precisa acompanhar a confirmacao da Cotacao.');
        miauw_eval_assert_same($firstKey, (string) ($_SESSION['miauw_pending_confirm_action']['command']['idempotency_key'] ?? ''), 'A confirmacao pendente precisa preservar a chave.');
        miauw_queue_confirmation($tool, $command, 'Eval sem escrita real', 1);
        $secondKey = (string) ($_SESSION['miauw_pending_confirm_action']['command']['idempotency_key'] ?? '');
        miauw_eval_assert($firstKey !== $secondKey, 'Duas operacoes iguais precisam de chaves distintas.');
        $command['idempotency_key'] = $firstKey;
        miauw_queue_confirmation($tool, $command, 'Eval sem escrita real', 1);
        miauw_eval_assert_same($firstKey, (string) ($_SESSION['miauw_pending_confirm_action']['command']['idempotency_key'] ?? ''), 'Uma chave existente nao pode ser substituida.');
        miauw_eval_reset_action_state();
    }
});

miauw_eval_add('fase5_traces_diagnostico', static function (): void {
    miauw_ensure_schema();
    miauw_trace_set_context(miauw_trace_new_id(), 0, 1, 0);
    miauw_trace_record('eval_trace', 'ok', array(
        'type' => 'eval',
        'summary' => 'Trace de avaliacao sem dado sensivel.',
        'payload' => array('ok' => true),
    ));

    $traces = miauw_diagnostics_recent_tool_traces(5);
    miauw_eval_assert(is_array($traces), 'Diagnostico de traces deve retornar lista.');
    miauw_eval_assert(count($traces) > 0, 'Trace de avaliacao nao apareceu no diagnostico.');
    miauw_eval_assert(isset($traces[0]['ferramenta'], $traces[0]['status']), 'Trace recente veio incompleto.');
});

miauw_eval_add('fase8_shadow_status_seguro', static function (): void {
    $status = miauw_agent_shadow_status();
    $json = json_encode($status, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

    miauw_eval_assert(is_array($status), 'Status do adaptador sombra deve ser array.');
    miauw_eval_assert(isset($status['configured'], $status['token_configured'], $status['on_send'], $status['timeout_ms']), 'Status sombra veio incompleto.');
    miauw_eval_assert(!isset($status['base_url'], $status['token']), 'Status sombra nao pode expor URL interna bruta nem token.');
    miauw_eval_assert(strpos((string) $json, 'http://') === false, 'Status sombra nao deve publicar URL interna.');
    miauw_eval_assert_no_forbidden((string) $json, 'Status sombra expos termo proibido.');
});

miauw_eval_add('fase8_shadow_skip_controlado', static function (): void {
    $result = miauw_agent_shadow_compare(
        0,
        'teste local sem chamada online',
        'resposta oficial php',
        'php-eval',
        true,
        array('enabled_override' => false)
    );

    miauw_eval_assert_same('skipped', (string) ($result['status'] ?? ''), 'Comparacao sombra desativada deve ser ignorada sem chamada online.');
    miauw_eval_assert_same('on_send_disabled', (string) ($result['reason'] ?? ''), 'Motivo do skip sombra deve ser claro.');
});

miauw_eval_add('fase8_shadow_similarity_basica', static function (): void {
    $similar = miauw_agent_shadow_text_similarity(
        'Preciso de produto, valor e responsavel para registrar a sangria.',
        'Para registrar a sangria, informe valor, produto/contexto e responsavel.'
    );
    $different = miauw_agent_shadow_text_similarity('cashback cliente compra', 'cotacao fornecedor preco');

    miauw_eval_assert($similar > $different, 'Similaridade sombra deveria diferenciar respostas parecidas de respostas distantes.');
    miauw_eval_assert($similar >= 0 && $similar <= 1, 'Similaridade sombra precisa ficar entre 0 e 1.');
});

miauw_eval_add('fase9_engine_switch_seguro', static function (): void {
    $engine = miauw_agent_engine();
    $runtime = miauw_agent_runtime_status(array('username' => 'adm'));

    miauw_eval_assert(in_array($engine, array('php', 'node_shadow', 'node'), true), 'Engine do Miauby precisa ficar em lista fechada.');
    miauw_eval_assert_same($engine, (string) ($runtime['engine'] ?? ''), 'Runtime precisa refletir engine atual.');
    miauw_eval_assert(!empty($runtime['engine_allowed']), 'Usuario adm precisa estar liberado para o corte controlado.');
    miauw_eval_assert(in_array((string) ($runtime['official_response_owner'] ?? ''), array('php', 'node'), true), 'Dono da resposta oficial precisa ser explicito.');
    miauw_eval_assert_same('php_mysql', (string) ($runtime['write_owner'] ?? ''), 'Corte de motor nao pode trocar escrita oficial ainda.');
    miauw_eval_assert(($runtime['route_cutover_enabled'] ?? true) === false, 'Corte por usuario nao pode trocar rota publica.');
    miauw_eval_assert(isset($runtime['maintenance'], $runtime['shadow']), 'Runtime precisa trazer manutencao e sombra.');
});

miauw_eval_add('fase9_manutencao_default_adm', static function (): void {
    $admStatus = miauw_maintenance_status(array('username' => 'adm'));
    $otherStatus = miauw_maintenance_status(array('username' => 'operador'));

    miauw_eval_assert(isset($admStatus['active'], $admStatus['can_send'], $admStatus['allowed_users']), 'Status de manutencao veio incompleto.');
    miauw_eval_assert(in_array('adm', (array) ($admStatus['allowed_users'] ?? array()), true), 'Adm precisa ser o usuario padrao liberado na manutencao.');
    if (!empty($admStatus['active'])) {
        miauw_eval_assert(!empty($admStatus['can_send']), 'Adm nao pode ser bloqueado durante manutencao.');
        miauw_eval_assert(empty($otherStatus['can_send']), 'Usuario comum deve ser bloqueado durante manutencao.');
    }
});

miauw_eval_add('falteiro_comando_compartilhado_case_insensitive', static function (): void {
    miauw_eval_assert(function_exists('miauw_skill_falteiro_command_candidate'), 'Detector compartilhado do Falteiro ausente.');
    miauw_eval_assert(miauw_skill_falteiro_command_candidate('Miauby falteiro losartana'), 'Falteiro em caixa mista deveria ser candidato.');
    miauw_eval_assert(miauw_skill_falteiro_command_candidate('MIAUBY ACABOU LOSARTANA'), 'Acabou em caixa alta deveria ser candidato.');
    miauw_eval_assert(miauw_skill_falteiro_command_candidate('Miauby ta faltando losartana 50mg'), 'Intencao natural de falta deveria ser candidata.');
    miauw_eval_assert(miauw_skill_falteiro_command_candidate('Miauby estamos sem dipirona'), 'Estamos sem deveria ser candidato.');
    miauw_eval_assert(miauw_skill_falteiro_command_candidate('Miauby coloca omeprazol 20mg no falteiro'), 'Acao no Falteiro deveria ser candidata.');
    miauw_eval_assert(miauw_skill_falteiro_command_candidate('Miauby precisa comprar losartana 50mg'), 'Necessidade de compra deveria ser candidata.');
    miauw_eval_assert(miauw_skill_falteiro_command_candidate('Miauby amoxicilina 500mg esta em falta'), 'Produto antes da intencao deveria ser candidato.');
    miauw_eval_assert(miauw_skill_falteiro_command_candidate('Miauby urgente popular metformina 850 falta'), 'Categoria antes do produto e da intencao deveria ser candidata.');
    miauw_eval_assert(miauw_skill_falteiro_command_candidate('Miauby metformina falta urgente popular 850'), 'Intencao no meio da frase deveria ser candidata.');
    miauw_eval_assert(miauw_skill_falteiro_command_candidate('Miauby precisa repor losartana 50mg'), 'Necessidade de reposicao deveria ser candidata.');
    miauw_eval_assert(miauw_skill_falteiro_command_candidate('Miauby reposicao de dipirona 500mg'), 'Reposicao direta deveria ser candidata.');
    miauw_eval_assert(miauw_skill_falteiro_command_candidate('Miauby comprar omeprazol 20mg'), 'Compra direta de produto deveria ser candidata.');
    miauw_eval_assert(miauw_skill_falteiro_command_candidate('Miauby losartana 50mg esta acabando'), 'Produto acabando deveria ser candidato.');
    miauw_eval_assert(miauw_skill_falteiro_command_candidate('Miauby nao temos amoxicilina 500mg'), 'Nao temos produto deveria ser candidato.');
    miauw_eval_assert(miauw_skill_falteiro_command_candidate('Miauby losartana 50 zerou'), 'Estoque zerado deveria ser candidato.');
    miauw_eval_assert(miauw_skill_falteiro_command_candidate('Miauby omeprazol 20 estoque baixo'), 'Estoque baixo deveria ser candidato.');
    miauw_eval_assert(miauw_skill_falteiro_command_candidate('Miauby dipirona 500mg so tem 2 caixas'), 'Quantidade baixa em estoque deveria ser candidata.');
    miauw_eval_assert(miauw_skill_falteiro_command_candidate('Miauby omeprazol 20 tem meia caixa'), 'Meia caixa em estoque deveria ser candidata.');
    miauw_eval_assert(miauw_skill_falteiro_command_candidate('Miauby protetor Nivea vai acabar'), 'Risco de ruptura deveria ser candidato.');
    miauw_eval_assert(miauw_skill_falteiro_command_candidate("Miauby falta\nlosartana 50mg\natenolol 25mg"), 'Lista por quebra de linha deveria manter a intencao do Falteiro.');
    miauw_eval_assert(miauw_skill_falteiro_command_candidate('Miauby losartana 50mg urgente'), 'Urgencia isolada com ativacao deveria ser candidata ao Falteiro.');
    miauw_eval_assert(!miauw_skill_falteiro_command_candidate('Miauby cotacao losartana'), 'Consulta comum nao pode virar Falteiro.');
    miauw_eval_assert(!miauw_skill_falteiro_command_candidate('qual produto faltou ontem?'), 'Pergunta sobre falta nao pode virar escrita.');
    miauw_eval_assert(!miauw_skill_falteiro_command_candidate('Miauby falta chegar'), 'Consulta de pedidos nao pode virar Falteiro.');
    miauw_eval_assert(!miauw_skill_falteiro_command_candidate('Miauby relatorio de falta'), 'Relatorio nao pode virar Falteiro.');
    miauw_eval_assert(!miauw_skill_falteiro_command_candidate('Miauby estamos sem internet'), 'Contexto sem estoque nao pode capturar indisponibilidade comum.');
    miauw_eval_assert(!miauw_skill_falteiro_command_candidate('losartana 50mg urgente'), 'Urgencia isolada sem ativacao nao deve executar escrita.');
    miauw_eval_assert(!miauw_skill_falteiro_command_candidate('Miauby cotacao urgente losartana'), 'Cotacao urgente explicita nao pode virar Falteiro.');
});

miauw_eval_add('fase22_interpretador_semantico_compartilhado', static function (): void {
    $GLOBALS['miauw_semantic_interpreter_override'] = static function (string $message, string $channel): array {
        return array(
            'ok' => true,
            'status' => 'resolved',
            'intent' => 'registrar_sangria',
            'module' => 'financeiro',
            'risk' => 'alto',
            'confidence' => 0.91,
            'canonical_message' => 'sangria 30 troco',
            'original_message' => $message,
            'channel' => $channel,
        );
    };

    $result = miauw_agent_semantic_interpretation('Miauby troco 30 sangria', 'internal');
    unset($GLOBALS['miauw_semantic_interpreter_override']);

    miauw_eval_assert(is_array($result), 'Interpretador semantico nao retornou contrato.');
    miauw_eval_assert_same('resolved', (string) ($result['status'] ?? ''), 'Status semantico incorreto.');
    miauw_eval_assert_same('sangria 30 troco', (string) ($result['canonical_message'] ?? ''), 'Mensagem canonica nao foi preservada.');
    miauw_eval_assert_same('internal', (string) ($result['channel'] ?? ''), 'Canal interno nao foi enviado ao interpretador.');
});

miauw_eval_add('fase22_mensagem_canonica_alimenta_parser_existente', static function (): void {
    miauw_eval_reset_action_state();
    miauw_trace_set_context(miauw_trace_new_id(), 0, 1, 0);
    $GLOBALS['miauw_semantic_interpreter_override'] = static function (): array {
        return array(
            'ok' => true,
            'status' => 'resolved',
            'intent' => 'registrar_sangria',
            'module' => 'financeiro',
            'risk' => 'alto',
            'confidence' => 0.91,
            'canonical_message' => 'sangria 30 Maria',
        );
    };

    $reply = miauw_try_controlled_action('Miauby Maria 30 sangria', 1, '', true);
    unset($GLOBALS['miauw_semantic_interpreter_override']);

    miauw_eval_assert(is_array($reply), 'Mensagem canonica deveria chegar ao parser financeiro existente.');
    miauw_eval_assert(is_array($reply['confirmation'] ?? null), 'Sangria reorganizada precisa continuar exigindo confirmacao.');
    miauw_eval_assert_contains('R$ 30,00', (string) ($reply['confirmation']['summary'] ?? ''), 'Valor da mensagem canonica nao chegou a confirmacao.');
    miauw_eval_reset_action_state();
});

miauw_eval_add('fase22_ambiguidade_bloqueia_acao_legada', static function (): void {
    miauw_eval_reset_action_state();
    $GLOBALS['miauw_semantic_interpreter_override'] = static function (): array {
        return array(
            'ok' => true,
            'status' => 'ambiguous',
            'risk' => 'medio',
            'clarification' => 'Voce quer cancelar o pedido ou a tarefa?',
        );
    };

    $reply = miauw_try_controlled_action('Miauby cancelar o pedido e a tarefa', 1);
    unset($GLOBALS['miauw_semantic_interpreter_override']);

    miauw_eval_assert(is_array($reply), 'Ambiguidade deveria gerar resposta segura.');
    miauw_eval_assert_same('miauw-semantic-clarification', (string) ($reply['model'] ?? ''), 'Ambiguidade passou para parser legado.');
    miauw_eval_assert_contains('pedido ou a tarefa', (string) ($reply['text'] ?? ''), 'Pergunta de desambiguacao perdeu as opcoes.');
    miauw_eval_assert(!isset($reply['confirmation']), 'Ambiguidade nao pode criar confirmacao.');
});

miauw_eval_add('fase22_negacao_bloqueia_acao_legada', static function (): void {
    miauw_eval_assert(miauw_semantic_interpretation_status_supported('blocked'), 'Contrato PHP rejeitou o status blocked do Agent.');
    miauw_eval_assert(!miauw_semantic_interpretation_status_supported('desconhecido'), 'Contrato PHP aceitou status sem suporte.');

    miauw_eval_reset_action_state();
    $GLOBALS['miauw_semantic_interpreter_override'] = static function (): array {
        return array(
            'ok' => true,
            'status' => 'blocked',
            'intent' => 'registrar_sangria',
            'module' => 'financeiro',
            'risk' => 'alto',
            'clarification' => 'Entendi. Nao vou executar essa acao.',
        );
    };

    $reply = miauw_try_controlled_action('Miauby nao faca sangria de 30', 1);
    unset($GLOBALS['miauw_semantic_interpreter_override']);

    miauw_eval_assert(is_array($reply), 'Negacao deveria gerar resposta segura.');
    miauw_eval_assert_same('miauw-semantic-blocked', (string) ($reply['model'] ?? ''), 'Negacao passou para parser legado.');
    miauw_eval_assert_contains('Nao vou executar', (string) ($reply['text'] ?? ''), 'Resposta de bloqueio perdeu a confirmacao de seguranca.');
    miauw_eval_assert(!isset($reply['confirmation']), 'Negacao nao pode criar confirmacao.');
});

miauw_eval_add('fase24_cashback_rapido_contrato_sem_confirmacao', static function (): void {
    $captured = array();
    $GLOBALS['miauw_cashback_quick_override'] = static function (array $payload) use (&$captured): array {
        $captured = $payload;
        return array(
            'ok' => true,
            'voucher' => array(
                'id' => 91,
                'gross_amount' => 35.0,
                'cashback_amount' => 1.75,
            ),
            'customer' => array('id' => 139, 'name' => 'Maria Silva'),
            'xp' => array('awarded' => true, 'points' => 250),
            'print' => array(
                'requested' => true,
                'receipt_type' => 'quick_voucher',
                'entity_id' => 91,
                'html' => '<!doctype html><html><body>Cashback</body></html>',
            ),
        );
    };

    $response = miauw_skill_create_quick_cashback(array(
        'intent' => 'criar_cashback_rapido',
        'entities' => array(
            array('type' => 'money', 'value' => '35'),
            array('type' => 'customer_id', 'value' => '#139'),
            array('type' => 'customer_name', 'value' => 'Maria Silva'),
            array('type' => 'phone', 'value' => '(44) 99999-9999'),
            array('type' => 'document', 'value' => '123.456.789-09'),
            array('type' => 'note', 'value' => 'Cliente prefere contato pelo WhatsApp'),
        ),
    ), array('id' => 7), 'interno:mensagem:123', 'internal');
    unset($GLOBALS['miauw_cashback_quick_override']);

    miauw_eval_assert_same('35', (string) ($captured['gross_amount'] ?? ''), 'Valor do Cashback nao foi preservado.');
    miauw_eval_assert_same(7, (int) ($captured['actor_user_id'] ?? 0), 'Usuario responsavel nao foi preservado.');
    miauw_eval_assert_same(139, (int) ($captured['customer']['client_id'] ?? 0), 'Codigo do cliente nao foi preservado.');
    miauw_eval_assert_same('(44) 99999-9999', (string) ($captured['customer']['phone'] ?? ''), 'Telefone foi confundido com valor.');
    miauw_eval_assert_same('123.456.789-09', (string) ($captured['customer']['document'] ?? ''), 'CPF nao chegou ao contrato protegido.');
    miauw_eval_assert(!empty($captured['request_print']), 'Miauby Interno precisa solicitar impressao local.');
    miauw_eval_assert_same(91, (int) ($response['voucher']['id'] ?? 0), 'Resposta idempotente perdeu o voucher.');

    $registry = miauw_skill_registry_public();
    $skill = (array) ($registry['criar_cashback_rapido'] ?? array());
    miauw_eval_assert_same('escrita', (string) ($skill['nivel'] ?? ''), 'Skill de Cashback precisa ser escrita auditada.');
    miauw_eval_assert(!empty($skill['local_action']), 'Skill de Cashback deve executar sem passar pelo modelo.');
    miauw_eval_assert(empty($skill['openai_tool']), 'Skill de Cashback nao deve depender da OpenAI.');
});

miauw_eval_add('fase24_cashback_impressao_local_frontend', static function (): void {
    $app = file_get_contents(__DIR__ . '/app.js');
    $widget = file_get_contents(__DIR__ . '/widget.js');
    $api = file_get_contents(__DIR__ . '/api.php');
    miauw_eval_assert(is_string($app) && strpos($app, 'printMiaubyReceipt(data.print)') !== false, 'Chat principal nao aciona o comprovante confiavel.');
    miauw_eval_assert(is_string($widget) && strpos($widget, 'printMiaubyReceipt(data.print)') !== false, 'Widget nao aciona o comprovante confiavel.');
    miauw_eval_assert(is_string($api) && strpos($api, "'receipt_type'") !== false, 'API nao devolve o contrato de impressao sanitizado.');
});

miauw_eval_add('fase23_memoria_conversacional_contrato_seguro', static function (): void {
    $sessionKey = miauw_structured_conversation_session_id();
    miauw_eval_assert(preg_match('/^[a-f0-9]{64}$/', $sessionKey) === 1, 'Identidade da sessao deve ser hash opaco de 64 caracteres.');
    miauw_eval_assert(miauw_pending_action_ttl_seconds() < 86400, 'Pendencia forte precisa expirar antes da conversa padrao.');

    miauw_eval_reset_action_state();
    miauw_eval_assert(!miauw_structured_has_legacy_pending_interaction(), 'Sessao limpa nao pode aparentar pendencia.');
    $_SESSION['miauw_pending_cotacao_encomenda'] = array('produto' => 'Losartana');
    miauw_eval_assert(miauw_structured_has_legacy_pending_interaction(), 'Pendencia legada deve ter prioridade sobre memoria estruturada.');
    unset($_SESSION['miauw_pending_cotacao_encomenda']);

    $reset = miauw_structured_conversation_direct_reply(array(
        'status' => 'reset',
        'reply' => 'Conversa encerrada. Contexto limpo.',
    ));
    miauw_eval_assert_contains('Contexto limpo', (string) ($reset['text'] ?? ''), 'Reset estruturado perdeu resposta direta.');

    $confirm = miauw_structured_conversation_direct_reply(array(
        'status' => 'confirm',
        'reply' => '',
    ));
    miauw_eval_assert_contains('Nada foi alterado', (string) ($confirm['text'] ?? ''), 'Confirmacao sem executor precisa falhar fechada.');
    miauw_eval_assert_same('Miauby: Tudo certo.', miauw_format_visible_reply('Tudo certo.'), 'Resposta interna perdeu o prefixo central.');
    miauw_eval_assert_same('Miauby: Tudo certo.', miauw_format_visible_reply('Miauby: Miauby: Tudo certo.'), 'Prefixo Miauby foi duplicado.');
});

miauw_eval_add('calendario_aposentado_sem_ferramenta_ou_consulta', static function (): void {
    $tools = miauw_openai_tools_by_name();
    miauw_eval_assert(!isset($tools['resumo_calendario']), 'Calendario retirado nao pode ser oferecido como ferramenta.');
    $registry = miauw_skill_registry();
    miauw_eval_assert(!isset($registry['resumo_calendario']), 'Calendario retirado nao pode permanecer no registro.');
    foreach (miauw_agent_text_command_catalog() as $contract) {
        miauw_eval_assert(($contract['module'] ?? '') !== 'calendario', 'Contrato aposentado ainda esta ativo.');
    }
    foreach (array('calendario', 'relatorio calendario agosto', 'plantao no calendario') as $message) {
        miauw_eval_assert(!in_array('calendario', miauw_skill_detect_modules($message), true), 'Calendario nao pode ser selecionado.');
        miauw_eval_assert_contains('retirado', miauw_skill_context_for_message($message), 'Pedido aposentado precisa recusa controlada antes de consultar dados.');
        miauw_eval_assert_same(null, miauw_skill_cotacao_encomenda_command_from_message($message), 'Calendario nao pode virar Encomenda.');
    }
    $skillsSource = file_get_contents(__DIR__ . '/miauw-skills.php');
    miauw_eval_assert(strpos((string) $skillsSource, "'cotacao', 'calendario'") === false, 'Relatorio geral ainda seleciona Calendario.');
    miauw_eval_assert(!function_exists('miauw_skill_calendario_internal_request'), 'Ponte HTTP aposentada ainda existe.');
});

$passed = 0;
$failed = 0;

foreach ($miauwEvalTests as $entry) {
    [$name, $test] = $entry;

    try {
        $test();
        $passed++;
        fwrite(STDOUT, '[PASS] ' . $name . PHP_EOL);
    } catch (Throwable $error) {
        $failed++;
        fwrite(STDERR, '[FAIL] ' . $name . ' - ' . $error->getMessage() . PHP_EOL);
    }
}

$total = count($miauwEvalTests);
fwrite(STDOUT, 'Miauby evals: ' . $passed . '/' . $total . ' passaram.' . PHP_EOL);

if ($failed > 0) {
    exit(1);
}
