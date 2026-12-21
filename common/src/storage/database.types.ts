export type Json =
    | string
    | number
    | boolean
    | null
    | { [key: string]: Json | undefined }
    | Json[]

export type Database = {
    public: {
        Tables: {
            ai_action_authorizations: {
                Row: {
                    cost_capture_error: string | null
                    created_at: string
                    cumulative_model_credit_debit_micros: number
                    cumulative_provider_cost_usd: number
                    first_dispatched_at: string | null
                    fixed_charge_micros: number
                    funding_source: string | null
                    id: string
                    model_id: string | null
                    model_mode: string
                    released_at: string | null
                    status: string
                    updated_at: string
                    user_action_id: string
                    user_id: string
                }
                Insert: {
                    cost_capture_error?: string | null
                    created_at?: string
                    cumulative_model_credit_debit_micros?: number
                    cumulative_provider_cost_usd?: number
                    first_dispatched_at?: string | null
                    fixed_charge_micros: number
                    funding_source?: string | null
                    id?: string
                    model_id?: string | null
                    model_mode: string
                    released_at?: string | null
                    status?: string
                    updated_at?: string
                    user_action_id: string
                    user_id: string
                }
                Update: {
                    cost_capture_error?: string | null
                    created_at?: string
                    cumulative_model_credit_debit_micros?: number
                    cumulative_provider_cost_usd?: number
                    first_dispatched_at?: string | null
                    fixed_charge_micros?: number
                    funding_source?: string | null
                    id?: string
                    model_id?: string | null
                    model_mode?: string
                    released_at?: string | null
                    status?: string
                    updated_at?: string
                    user_action_id?: string
                    user_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'ai_action_authorizations_user_id_fkey'
                        columns: ['user_id']
                        isOneToOne: false
                        referencedRelation: 'user_profiles'
                        referencedColumns: ['id']
                    },
                ]
            }
            ai_model_capability_catalogs: {
                Row: {
                    catalog: Json
                    refreshed_at: string
                    source: string
                }
                Insert: {
                    catalog: Json
                    refreshed_at: string
                    source: string
                }
                Update: {
                    catalog?: Json
                    refreshed_at?: string
                    source?: string
                }
                Relationships: []
            }
            ai_runtime_approvals: {
                Row: {
                    created_at: string
                    decided_at: string | null
                    decision: Json | null
                    execution_id: string
                    expires_at: string | null
                    id: string
                    policy_snapshot: Json
                    provider_correlation_id: string | null
                    request: Json
                    session_generation: number
                    status: string
                    tool_call_id: string
                    user_id: string
                }
                Insert: {
                    created_at?: string
                    decided_at?: string | null
                    decision?: Json | null
                    execution_id: string
                    expires_at?: string | null
                    id?: string
                    policy_snapshot?: Json
                    provider_correlation_id?: string | null
                    request?: Json
                    session_generation: number
                    status?: string
                    tool_call_id: string
                    user_id: string
                }
                Update: {
                    created_at?: string
                    decided_at?: string | null
                    decision?: Json | null
                    execution_id?: string
                    expires_at?: string | null
                    id?: string
                    policy_snapshot?: Json
                    provider_correlation_id?: string | null
                    request?: Json
                    session_generation?: number
                    status?: string
                    tool_call_id?: string
                    user_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'ai_runtime_approvals_execution_id_fkey'
                        columns: ['execution_id']
                        isOneToOne: false
                        referencedRelation: 'ai_runtime_executions'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'ai_runtime_approvals_user_id_fkey'
                        columns: ['user_id']
                        isOneToOne: false
                        referencedRelation: 'user_profiles'
                        referencedColumns: ['id']
                    },
                ]
            }
            ai_runtime_artifacts: {
                Row: {
                    artifact_type: string
                    created_at: string
                    execution_id: string
                    id: string
                    payload: Json
                    storage_path: string | null
                    title: string | null
                    user_id: string
                }
                Insert: {
                    artifact_type: string
                    created_at?: string
                    execution_id: string
                    id?: string
                    payload?: Json
                    storage_path?: string | null
                    title?: string | null
                    user_id: string
                }
                Update: {
                    artifact_type?: string
                    created_at?: string
                    execution_id?: string
                    id?: string
                    payload?: Json
                    storage_path?: string | null
                    title?: string | null
                    user_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'ai_runtime_artifacts_execution_id_fkey'
                        columns: ['execution_id']
                        isOneToOne: false
                        referencedRelation: 'ai_runtime_executions'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'ai_runtime_artifacts_user_id_fkey'
                        columns: ['user_id']
                        isOneToOne: false
                        referencedRelation: 'user_profiles'
                        referencedColumns: ['id']
                    },
                ]
            }
            ai_runtime_connections: {
                Row: {
                    auth_mode: string
                    capabilities: Json
                    created_at: string
                    credential_ciphertext: string
                    credential_hint: string | null
                    credential_iv: string
                    display_name: string | null
                    expires_at: string | null
                    id: string
                    last_error: Json | null
                    provider: string
                    provider_account_id: string | null
                    runtime_metadata: Json
                    status: string
                    updated_at: string
                    user_id: string
                    validated_at: string | null
                }
                Insert: {
                    auth_mode: string
                    capabilities?: Json
                    created_at?: string
                    credential_ciphertext: string
                    credential_hint?: string | null
                    credential_iv: string
                    display_name?: string | null
                    expires_at?: string | null
                    id?: string
                    last_error?: Json | null
                    provider: string
                    provider_account_id?: string | null
                    runtime_metadata?: Json
                    status?: string
                    updated_at?: string
                    user_id: string
                    validated_at?: string | null
                }
                Update: {
                    auth_mode?: string
                    capabilities?: Json
                    created_at?: string
                    credential_ciphertext?: string
                    credential_hint?: string | null
                    credential_iv?: string
                    display_name?: string | null
                    expires_at?: string | null
                    id?: string
                    last_error?: Json | null
                    provider?: string
                    provider_account_id?: string | null
                    runtime_metadata?: Json
                    status?: string
                    updated_at?: string
                    user_id?: string
                    validated_at?: string | null
                }
                Relationships: [
                    {
                        foreignKeyName: 'ai_runtime_connections_user_id_fkey'
                        columns: ['user_id']
                        isOneToOne: false
                        referencedRelation: 'user_profiles'
                        referencedColumns: ['id']
                    },
                ]
            }
            ai_runtime_events: {
                Row: {
                    created_at: string
                    event_type: string
                    execution_id: string
                    id: string
                    payload: Json
                    provider: string
                    provider_event_id: string | null
                    schema_version: number
                    sequence: number
                    user_id: string
                }
                Insert: {
                    created_at?: string
                    event_type: string
                    execution_id: string
                    id?: string
                    payload?: Json
                    provider: string
                    provider_event_id?: string | null
                    schema_version?: number
                    sequence: number
                    user_id: string
                }
                Update: {
                    created_at?: string
                    event_type?: string
                    execution_id?: string
                    id?: string
                    payload?: Json
                    provider?: string
                    provider_event_id?: string | null
                    schema_version?: number
                    sequence?: number
                    user_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'ai_runtime_events_execution_id_fkey'
                        columns: ['execution_id']
                        isOneToOne: false
                        referencedRelation: 'ai_runtime_executions'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'ai_runtime_events_user_id_fkey'
                        columns: ['user_id']
                        isOneToOne: false
                        referencedRelation: 'user_profiles'
                        referencedColumns: ['id']
                    },
                ]
            }
            ai_runtime_executions: {
                Row: {
                    accepted_by_provider_at: string | null
                    adapter_version: string
                    attempt: number
                    completed_at: string | null
                    connection_id: string
                    correlation: Json
                    created_at: string
                    error: Json | null
                    expected_state_generation: number | null
                    id: string
                    input: Json
                    policy_snapshot: Json
                    result: Json | null
                    runtime_image_digest: string | null
                    runtime_version: string
                    session_id: string | null
                    started_at: string | null
                    status: string
                    task_kind: string
                    updated_at: string
                    user_id: string
                }
                Insert: {
                    accepted_by_provider_at?: string | null
                    adapter_version: string
                    attempt?: number
                    completed_at?: string | null
                    connection_id: string
                    correlation?: Json
                    created_at?: string
                    error?: Json | null
                    expected_state_generation?: number | null
                    id?: string
                    input?: Json
                    policy_snapshot?: Json
                    result?: Json | null
                    runtime_image_digest?: string | null
                    runtime_version: string
                    session_id?: string | null
                    started_at?: string | null
                    status?: string
                    task_kind: string
                    updated_at?: string
                    user_id: string
                }
                Update: {
                    accepted_by_provider_at?: string | null
                    adapter_version?: string
                    attempt?: number
                    completed_at?: string | null
                    connection_id?: string
                    correlation?: Json
                    created_at?: string
                    error?: Json | null
                    expected_state_generation?: number | null
                    id?: string
                    input?: Json
                    policy_snapshot?: Json
                    result?: Json | null
                    runtime_image_digest?: string | null
                    runtime_version?: string
                    session_id?: string | null
                    started_at?: string | null
                    status?: string
                    task_kind?: string
                    updated_at?: string
                    user_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'ai_runtime_executions_connection_id_fkey'
                        columns: ['connection_id']
                        isOneToOne: false
                        referencedRelation: 'ai_runtime_connections'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'ai_runtime_executions_session_id_fkey'
                        columns: ['session_id']
                        isOneToOne: false
                        referencedRelation: 'ai_runtime_sessions'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'ai_runtime_executions_user_id_fkey'
                        columns: ['user_id']
                        isOneToOne: false
                        referencedRelation: 'user_profiles'
                        referencedColumns: ['id']
                    },
                ]
            }
            ai_runtime_mcp_tokens: {
                Row: {
                    created_at: string
                    execution_id: string
                    expires_at: string
                    revoked_at: string | null
                    scopes: string[]
                    token_hash: string
                    user_id: string
                }
                Insert: {
                    created_at?: string
                    execution_id: string
                    expires_at: string
                    revoked_at?: string | null
                    scopes?: string[]
                    token_hash: string
                    user_id: string
                }
                Update: {
                    created_at?: string
                    execution_id?: string
                    expires_at?: string
                    revoked_at?: string | null
                    scopes?: string[]
                    token_hash?: string
                    user_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'ai_runtime_mcp_tokens_execution_id_fkey'
                        columns: ['execution_id']
                        isOneToOne: false
                        referencedRelation: 'ai_runtime_executions'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'ai_runtime_mcp_tokens_user_id_fkey'
                        columns: ['user_id']
                        isOneToOne: false
                        referencedRelation: 'user_profiles'
                        referencedColumns: ['id']
                    },
                ]
            }
            ai_runtime_session_checkpoints: {
                Row: {
                    adapter_version: string
                    capability_snapshot: Json
                    connection_id: string
                    created_at: string
                    execution_id: string
                    memex_thread_id: string | null
                    native_session_id: string | null
                    runtime_version: string
                    session_id: string
                    state_bundle_checksum: string | null
                    state_bundle_path: string | null
                    state_generation: number
                    state_mode: string
                    user_id: string
                    workspace_id: string
                }
                Insert: {
                    adapter_version: string
                    capability_snapshot: Json
                    connection_id: string
                    created_at?: string
                    execution_id: string
                    memex_thread_id?: string | null
                    native_session_id?: string | null
                    runtime_version: string
                    session_id: string
                    state_bundle_checksum?: string | null
                    state_bundle_path?: string | null
                    state_generation: number
                    state_mode: string
                    user_id: string
                    workspace_id: string
                }
                Update: {
                    adapter_version?: string
                    capability_snapshot?: Json
                    connection_id?: string
                    created_at?: string
                    execution_id?: string
                    memex_thread_id?: string | null
                    native_session_id?: string | null
                    runtime_version?: string
                    session_id?: string
                    state_bundle_checksum?: string | null
                    state_bundle_path?: string | null
                    state_generation?: number
                    state_mode?: string
                    user_id?: string
                    workspace_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'ai_runtime_session_checkpoints_connection_id_fkey'
                        columns: ['connection_id']
                        isOneToOne: false
                        referencedRelation: 'ai_runtime_connections'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'ai_runtime_session_checkpoints_execution_id_fkey'
                        columns: ['execution_id']
                        isOneToOne: true
                        referencedRelation: 'ai_runtime_executions'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'ai_runtime_session_checkpoints_session_id_fkey'
                        columns: ['session_id']
                        isOneToOne: false
                        referencedRelation: 'ai_runtime_sessions'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'ai_runtime_session_checkpoints_user_id_fkey'
                        columns: ['user_id']
                        isOneToOne: false
                        referencedRelation: 'user_profiles'
                        referencedColumns: ['id']
                    },
                ]
            }
            ai_runtime_sessions: {
                Row: {
                    adapter_version: string
                    capability_snapshot: Json
                    connection_id: string
                    conversation_revision: number
                    created_at: string
                    id: string
                    last_committed_sequence: number
                    lease_execution_id: string | null
                    lease_expires_at: string | null
                    lease_token: string | null
                    memex_thread_id: string | null
                    provider_session_id: string | null
                    runtime_version: string
                    state_bundle_checksum: string | null
                    state_bundle_path: string | null
                    state_generation: number
                    state_mode: string
                    status: string
                    task_kind: string
                    updated_at: string
                    user_id: string
                    workspace_id: string
                }
                Insert: {
                    adapter_version: string
                    capability_snapshot?: Json
                    connection_id: string
                    conversation_revision?: number
                    created_at?: string
                    id?: string
                    last_committed_sequence?: number
                    lease_execution_id?: string | null
                    lease_expires_at?: string | null
                    lease_token?: string | null
                    memex_thread_id?: string | null
                    provider_session_id?: string | null
                    runtime_version: string
                    state_bundle_checksum?: string | null
                    state_bundle_path?: string | null
                    state_generation?: number
                    state_mode: string
                    status?: string
                    task_kind: string
                    updated_at?: string
                    user_id: string
                    workspace_id?: string
                }
                Update: {
                    adapter_version?: string
                    capability_snapshot?: Json
                    connection_id?: string
                    conversation_revision?: number
                    created_at?: string
                    id?: string
                    last_committed_sequence?: number
                    lease_execution_id?: string | null
                    lease_expires_at?: string | null
                    lease_token?: string | null
                    memex_thread_id?: string | null
                    provider_session_id?: string | null
                    runtime_version?: string
                    state_bundle_checksum?: string | null
                    state_bundle_path?: string | null
                    state_generation?: number
                    state_mode?: string
                    status?: string
                    task_kind?: string
                    updated_at?: string
                    user_id?: string
                    workspace_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'ai_runtime_sessions_connection_id_fkey'
                        columns: ['connection_id']
                        isOneToOne: false
                        referencedRelation: 'ai_runtime_connections'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'ai_runtime_sessions_lease_execution_fkey'
                        columns: ['lease_execution_id']
                        isOneToOne: false
                        referencedRelation: 'ai_runtime_executions'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'ai_runtime_sessions_user_id_fkey'
                        columns: ['user_id']
                        isOneToOne: false
                        referencedRelation: 'user_profiles'
                        referencedColumns: ['id']
                    },
                ]
            }
            ai_runtime_task_preferences: {
                Row: {
                    beta_enabled: boolean
                    connection_id: string | null
                    created_at: string
                    model_id: string | null
                    task_kind: string
                    updated_at: string
                    user_id: string
                }
                Insert: {
                    beta_enabled?: boolean
                    connection_id?: string | null
                    created_at?: string
                    model_id?: string | null
                    task_kind: string
                    updated_at?: string
                    user_id: string
                }
                Update: {
                    beta_enabled?: boolean
                    connection_id?: string | null
                    created_at?: string
                    model_id?: string | null
                    task_kind?: string
                    updated_at?: string
                    user_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'ai_runtime_task_preferences_connection_id_fkey'
                        columns: ['connection_id']
                        isOneToOne: false
                        referencedRelation: 'ai_runtime_connections'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'ai_runtime_task_preferences_user_id_fkey'
                        columns: ['user_id']
                        isOneToOne: false
                        referencedRelation: 'user_profiles'
                        referencedColumns: ['id']
                    },
                ]
            }
            billing_webhook_events: {
                Row: {
                    billing_period_start: number | null
                    event_key: string
                    event_type: string
                    processed_at: string
                    product_id: string | null
                    provider: string
                    resource_id: string | null
                    user_id: string | null
                }
                Insert: {
                    billing_period_start?: number | null
                    event_key: string
                    event_type: string
                    processed_at?: string
                    product_id?: string | null
                    provider: string
                    resource_id?: string | null
                    user_id?: string | null
                }
                Update: {
                    billing_period_start?: number | null
                    event_key?: string
                    event_type?: string
                    processed_at?: string
                    product_id?: string | null
                    provider?: string
                    resource_id?: string | null
                    user_id?: string | null
                }
                Relationships: []
            }
            blog_posts: {
                Row: {
                    created_at: string
                    data: Json
                    published_at: string | null
                    slug: string
                    updated_at: string
                }
                Insert: {
                    created_at?: string
                    data: Json
                    published_at?: string | null
                    slug: string
                    updated_at?: string
                }
                Update: {
                    created_at?: string
                    data?: Json
                    published_at?: string | null
                    slug?: string
                    updated_at?: string
                }
                Relationships: []
            }
            book_identity_aliases: {
                Row: {
                    alias_key: string
                    alias_source: string
                    book_content_id: string
                    confidence: string
                    created_at: string
                    id: string
                    metadata: Json
                    updated_at: string
                }
                Insert: {
                    alias_key: string
                    alias_source: string
                    book_content_id: string
                    confidence?: string
                    created_at?: string
                    id?: string
                    metadata?: Json
                    updated_at?: string
                }
                Update: {
                    alias_key?: string
                    alias_source?: string
                    book_content_id?: string
                    confidence?: string
                    created_at?: string
                    id?: string
                    metadata?: Json
                    updated_at?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'book_identity_aliases_book_content_id_fkey'
                        columns: ['book_content_id']
                        isOneToOne: false
                        referencedRelation: 'content_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'book_identity_aliases_book_content_id_fkey'
                        columns: ['book_content_id']
                        isOneToOne: false
                        referencedRelation: 'ui_e2e_image_enrichment_readiness'
                        referencedColumns: ['content_entity_id']
                    },
                ]
            }
            chat_thread_executions: {
                Row: {
                    created_at: string
                    run_id: string
                    state: Json
                    status: string
                    thread_id: string
                    updated_at: string
                    user_id: string
                }
                Insert: {
                    created_at?: string
                    run_id: string
                    state: Json
                    status: string
                    thread_id: string
                    updated_at?: string
                    user_id: string
                }
                Update: {
                    created_at?: string
                    run_id?: string
                    state?: Json
                    status?: string
                    thread_id?: string
                    updated_at?: string
                    user_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'chat_thread_executions_thread_id_fkey'
                        columns: ['thread_id']
                        isOneToOne: true
                        referencedRelation: 'content_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'chat_thread_executions_thread_id_fkey'
                        columns: ['thread_id']
                        isOneToOne: true
                        referencedRelation: 'ui_e2e_image_enrichment_readiness'
                        referencedColumns: ['content_entity_id']
                    },
                ]
            }
            chat_thread_indexing_queue: {
                Row: {
                    attempts: number
                    available_at: string
                    claim_id: string | null
                    claim_revision: number | null
                    claimed_at: string | null
                    created_at: string
                    indexed_revision: number
                    last_error: string | null
                    lease_expires_at: string | null
                    revision: number
                    thread_id: string
                    updated_at: string
                }
                Insert: {
                    attempts?: number
                    available_at?: string
                    claim_id?: string | null
                    claim_revision?: number | null
                    claimed_at?: string | null
                    created_at?: string
                    indexed_revision?: number
                    last_error?: string | null
                    lease_expires_at?: string | null
                    revision?: number
                    thread_id: string
                    updated_at?: string
                }
                Update: {
                    attempts?: number
                    available_at?: string
                    claim_id?: string | null
                    claim_revision?: number | null
                    claimed_at?: string | null
                    created_at?: string
                    indexed_revision?: number
                    last_error?: string | null
                    lease_expires_at?: string | null
                    revision?: number
                    thread_id?: string
                    updated_at?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'chat_thread_indexing_queue_thread_id_fkey'
                        columns: ['thread_id']
                        isOneToOne: true
                        referencedRelation: 'content_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'chat_thread_indexing_queue_thread_id_fkey'
                        columns: ['thread_id']
                        isOneToOne: true
                        referencedRelation: 'ui_e2e_image_enrichment_readiness'
                        referencedColumns: ['content_entity_id']
                    },
                ]
            }
            chat_thread_messages: {
                Row: {
                    agent_event_index: number | null
                    agent_run_id: string | null
                    content: Json
                    created_at: string
                    id: string
                    is_draft: boolean
                    resource_id: string
                    role: string
                    sequence: number
                    thread_id: string
                    type: string
                    updated_at: string
                    user_id: string
                    visibility: string | null
                }
                Insert: {
                    agent_event_index?: number | null
                    agent_run_id?: string | null
                    content: Json
                    created_at: string
                    id: string
                    is_draft?: boolean
                    resource_id: string
                    role: string
                    sequence?: number
                    thread_id: string
                    type: string
                    updated_at?: string
                    user_id: string
                    visibility?: string | null
                }
                Update: {
                    agent_event_index?: number | null
                    agent_run_id?: string | null
                    content?: Json
                    created_at?: string
                    id?: string
                    is_draft?: boolean
                    resource_id?: string
                    role?: string
                    sequence?: number
                    thread_id?: string
                    type?: string
                    updated_at?: string
                    user_id?: string
                    visibility?: string | null
                }
                Relationships: [
                    {
                        foreignKeyName: 'chat_thread_messages_thread_id_fkey'
                        columns: ['thread_id']
                        isOneToOne: false
                        referencedRelation: 'content_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'chat_thread_messages_thread_id_fkey'
                        columns: ['thread_id']
                        isOneToOne: false
                        referencedRelation: 'ui_e2e_image_enrichment_readiness'
                        referencedColumns: ['content_entity_id']
                    },
                ]
            }
            chat_thread_state: {
                Row: {
                    created_at: string
                    state_type: string
                    thread_id: string
                    updated_at: string
                    user_id: string
                    value: Json
                }
                Insert: {
                    created_at?: string
                    state_type: string
                    thread_id: string
                    updated_at?: string
                    user_id: string
                    value: Json
                }
                Update: {
                    created_at?: string
                    state_type?: string
                    thread_id?: string
                    updated_at?: string
                    user_id?: string
                    value?: Json
                }
                Relationships: [
                    {
                        foreignKeyName: 'chat_thread_state_thread_id_fkey'
                        columns: ['thread_id']
                        isOneToOne: false
                        referencedRelation: 'content_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'chat_thread_state_thread_id_fkey'
                        columns: ['thread_id']
                        isOneToOne: false
                        referencedRelation: 'ui_e2e_image_enrichment_readiness'
                        referencedColumns: ['content_entity_id']
                    },
                ]
            }
            codex_realtime_pairing_tickets: {
                Row: {
                    consumed_at: string | null
                    created_at: string
                    expires_at: string
                    handoff_destination_id: string
                    mcp_oauth_client_id: string
                    token_hash: string
                    user_id: string
                }
                Insert: {
                    consumed_at?: string | null
                    created_at?: string
                    expires_at: string
                    handoff_destination_id: string
                    mcp_oauth_client_id: string
                    token_hash: string
                    user_id: string
                }
                Update: {
                    consumed_at?: string | null
                    created_at?: string
                    expires_at?: string
                    handoff_destination_id?: string
                    mcp_oauth_client_id?: string
                    token_hash?: string
                    user_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'codex_realtime_pairing_tickets_handoff_destination_id_fkey'
                        columns: ['handoff_destination_id']
                        isOneToOne: false
                        referencedRelation: 'handoff_destinations'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'codex_realtime_pairing_tickets_mcp_oauth_client_id_fkey'
                        columns: ['mcp_oauth_client_id']
                        isOneToOne: false
                        referencedRelation: 'mcp_oauth_clients'
                        referencedColumns: ['client_id']
                    },
                ]
            }
            content_body_object_deletions: {
                Row: {
                    content_entity_id: string
                    enqueued_at: string
                    path: string
                }
                Insert: {
                    content_entity_id: string
                    enqueued_at?: string
                    path: string
                }
                Update: {
                    content_entity_id?: string
                    enqueued_at?: string
                    path?: string
                }
                Relationships: []
            }
            content_entities: {
                Row: {
                    created_at: string
                    domain: string | null
                    external_id: string | null
                    id: string
                    lifecycle_status: string | null
                    metadata: Json
                    type: Database['public']['Enums']['content_entity_type']
                    updated_at: string
                    user_id: string | null
                }
                Insert: {
                    created_at?: string
                    domain?: string | null
                    external_id?: string | null
                    id?: string
                    lifecycle_status?: string | null
                    metadata?: Json
                    type: Database['public']['Enums']['content_entity_type']
                    updated_at?: string
                    user_id?: string | null
                }
                Update: {
                    created_at?: string
                    domain?: string | null
                    external_id?: string | null
                    id?: string
                    lifecycle_status?: string | null
                    metadata?: Json
                    type?: Database['public']['Enums']['content_entity_type']
                    updated_at?: string
                    user_id?: string | null
                }
                Relationships: []
            }
            content_entities_relationships: {
                Row: {
                    created_at: string
                    id: string
                    relationship_type:
                        | Database['public']['Enums']['content_entity_relationship_type']
                        | null
                    source_id: string
                    target_id: string
                }
                Insert: {
                    created_at?: string
                    id?: string
                    relationship_type?:
                        | Database['public']['Enums']['content_entity_relationship_type']
                        | null
                    source_id: string
                    target_id: string
                }
                Update: {
                    created_at?: string
                    id?: string
                    relationship_type?:
                        | Database['public']['Enums']['content_entity_relationship_type']
                        | null
                    source_id?: string
                    target_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'content_entities_relationships_source_id_fkey'
                        columns: ['source_id']
                        isOneToOne: false
                        referencedRelation: 'content_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'content_entities_relationships_source_id_fkey'
                        columns: ['source_id']
                        isOneToOne: false
                        referencedRelation: 'ui_e2e_image_enrichment_readiness'
                        referencedColumns: ['content_entity_id']
                    },
                    {
                        foreignKeyName: 'content_entities_relationships_target_id_fkey'
                        columns: ['target_id']
                        isOneToOne: false
                        referencedRelation: 'content_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'content_entities_relationships_target_id_fkey'
                        columns: ['target_id']
                        isOneToOne: false
                        referencedRelation: 'ui_e2e_image_enrichment_readiness'
                        referencedColumns: ['content_entity_id']
                    },
                ]
            }
            content_entity_named_entities: {
                Row: {
                    content_entity_id: string
                    created_at: string
                    evidence_count: number
                    extraction_certainty: string
                    id: string
                    named_entity_id: string
                    updated_at: string
                }
                Insert: {
                    content_entity_id: string
                    created_at?: string
                    evidence_count?: number
                    extraction_certainty?: string
                    id?: string
                    named_entity_id: string
                    updated_at?: string
                }
                Update: {
                    content_entity_id?: string
                    created_at?: string
                    evidence_count?: number
                    extraction_certainty?: string
                    id?: string
                    named_entity_id?: string
                    updated_at?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'content_entity_named_entities_content_entity_id_fkey'
                        columns: ['content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'content_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'content_entity_named_entities_content_entity_id_fkey'
                        columns: ['content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'ui_e2e_image_enrichment_readiness'
                        referencedColumns: ['content_entity_id']
                    },
                    {
                        foreignKeyName: 'content_entity_named_entities_named_entity_id_fkey'
                        columns: ['named_entity_id']
                        isOneToOne: false
                        referencedRelation: 'named_entities'
                        referencedColumns: ['id']
                    },
                ]
            }
            content_processing_requests: {
                Row: {
                    auto_tagging_attempts: number
                    auto_tagging_error: string | null
                    auto_tagging_finished_at: string | null
                    auto_tagging_started_at: string | null
                    auto_tagging_status: string
                    content_entity_id: string | null
                    content_type: string | null
                    created_at: string
                    current_stage: string
                    enrichment_attempts: number
                    enrichment_error: string | null
                    enrichment_finished_at: string | null
                    enrichment_started_at: string | null
                    enrichment_status: string
                    fetch_attempts: number
                    fetch_error: string | null
                    fetch_finished_at: string | null
                    fetch_started_at: string | null
                    fetch_status: string
                    id: string
                    indexing_attempts: number
                    indexing_error: string | null
                    indexing_finished_at: string | null
                    indexing_started_at: string | null
                    indexing_status: string
                    last_error_message: string | null
                    last_error_stage: string | null
                    migration_completed_at: string | null
                    migration_error: string | null
                    migration_item_id: string | null
                    migration_item_kind: string | null
                    migration_run_id: string | null
                    original_payload: Json
                    original_payload_hash: string | null
                    overall_status: string
                    parent_request_id: string | null
                    result_payload: Json
                    source: string
                    transcription_progress: Json | null
                    updated_at: string
                    user_id: string | null
                }
                Insert: {
                    auto_tagging_attempts?: number
                    auto_tagging_error?: string | null
                    auto_tagging_finished_at?: string | null
                    auto_tagging_started_at?: string | null
                    auto_tagging_status?: string
                    content_entity_id?: string | null
                    content_type?: string | null
                    created_at?: string
                    current_stage?: string
                    enrichment_attempts?: number
                    enrichment_error?: string | null
                    enrichment_finished_at?: string | null
                    enrichment_started_at?: string | null
                    enrichment_status?: string
                    fetch_attempts?: number
                    fetch_error?: string | null
                    fetch_finished_at?: string | null
                    fetch_started_at?: string | null
                    fetch_status?: string
                    id?: string
                    indexing_attempts?: number
                    indexing_error?: string | null
                    indexing_finished_at?: string | null
                    indexing_started_at?: string | null
                    indexing_status?: string
                    last_error_message?: string | null
                    last_error_stage?: string | null
                    migration_completed_at?: string | null
                    migration_error?: string | null
                    migration_item_id?: string | null
                    migration_item_kind?: string | null
                    migration_run_id?: string | null
                    original_payload: Json
                    original_payload_hash?: string | null
                    overall_status?: string
                    parent_request_id?: string | null
                    result_payload?: Json
                    source?: string
                    transcription_progress?: Json | null
                    updated_at?: string
                    user_id?: string | null
                }
                Update: {
                    auto_tagging_attempts?: number
                    auto_tagging_error?: string | null
                    auto_tagging_finished_at?: string | null
                    auto_tagging_started_at?: string | null
                    auto_tagging_status?: string
                    content_entity_id?: string | null
                    content_type?: string | null
                    created_at?: string
                    current_stage?: string
                    enrichment_attempts?: number
                    enrichment_error?: string | null
                    enrichment_finished_at?: string | null
                    enrichment_started_at?: string | null
                    enrichment_status?: string
                    fetch_attempts?: number
                    fetch_error?: string | null
                    fetch_finished_at?: string | null
                    fetch_started_at?: string | null
                    fetch_status?: string
                    id?: string
                    indexing_attempts?: number
                    indexing_error?: string | null
                    indexing_finished_at?: string | null
                    indexing_started_at?: string | null
                    indexing_status?: string
                    last_error_message?: string | null
                    last_error_stage?: string | null
                    migration_completed_at?: string | null
                    migration_error?: string | null
                    migration_item_id?: string | null
                    migration_item_kind?: string | null
                    migration_run_id?: string | null
                    original_payload?: Json
                    original_payload_hash?: string | null
                    overall_status?: string
                    parent_request_id?: string | null
                    result_payload?: Json
                    source?: string
                    transcription_progress?: Json | null
                    updated_at?: string
                    user_id?: string | null
                }
                Relationships: [
                    {
                        foreignKeyName: 'content_processing_requests_migration_run_id_fkey'
                        columns: ['migration_run_id']
                        isOneToOne: false
                        referencedRelation: 'user_data_migration_runs'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'content_processing_requests_parent_request_id_fkey'
                        columns: ['parent_request_id']
                        isOneToOne: false
                        referencedRelation: 'content_processing_requests'
                        referencedColumns: ['id']
                    },
                ]
            }
            content_search_chunk_anchors: {
                Row: {
                    created_at: string
                    ordinal: number
                    role: string
                    search_chunk_id: string
                    selector_content_entity_id: string
                    updated_at: string
                }
                Insert: {
                    created_at?: string
                    ordinal?: number
                    role?: string
                    search_chunk_id: string
                    selector_content_entity_id: string
                    updated_at?: string
                }
                Update: {
                    created_at?: string
                    ordinal?: number
                    role?: string
                    search_chunk_id?: string
                    selector_content_entity_id?: string
                    updated_at?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'content_search_chunk_anchors_search_chunk_id_fkey'
                        columns: ['search_chunk_id']
                        isOneToOne: false
                        referencedRelation: 'content_search_chunks'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'content_search_chunk_anchors_selector_content_entity_id_fkey'
                        columns: ['selector_content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'content_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'content_search_chunk_anchors_selector_content_entity_id_fkey'
                        columns: ['selector_content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'ui_e2e_image_enrichment_readiness'
                        referencedColumns: ['content_entity_id']
                    },
                ]
            }
            content_search_chunk_named_entities: {
                Row: {
                    content_entity_id: string
                    created_at: string
                    extraction_certainty: string
                    id: string
                    mention_text: string
                    named_entity_id: string
                    normalized_mention: string
                    search_chunk_id: string
                    selector_content_entity_id: string | null
                }
                Insert: {
                    content_entity_id: string
                    created_at?: string
                    extraction_certainty?: string
                    id?: string
                    mention_text: string
                    named_entity_id: string
                    normalized_mention: string
                    search_chunk_id: string
                    selector_content_entity_id?: string | null
                }
                Update: {
                    content_entity_id?: string
                    created_at?: string
                    extraction_certainty?: string
                    id?: string
                    mention_text?: string
                    named_entity_id?: string
                    normalized_mention?: string
                    search_chunk_id?: string
                    selector_content_entity_id?: string | null
                }
                Relationships: [
                    {
                        foreignKeyName: 'content_search_chunk_named_enti_selector_content_entity_id_fkey'
                        columns: ['selector_content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'content_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'content_search_chunk_named_enti_selector_content_entity_id_fkey'
                        columns: ['selector_content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'ui_e2e_image_enrichment_readiness'
                        referencedColumns: ['content_entity_id']
                    },
                    {
                        foreignKeyName: 'content_search_chunk_named_entities_content_entity_id_fkey'
                        columns: ['content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'content_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'content_search_chunk_named_entities_content_entity_id_fkey'
                        columns: ['content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'ui_e2e_image_enrichment_readiness'
                        referencedColumns: ['content_entity_id']
                    },
                    {
                        foreignKeyName: 'content_search_chunk_named_entities_named_entity_id_fkey'
                        columns: ['named_entity_id']
                        isOneToOne: false
                        referencedRelation: 'named_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'content_search_chunk_named_entities_search_chunk_id_fkey'
                        columns: ['search_chunk_id']
                        isOneToOne: false
                        referencedRelation: 'content_search_chunks'
                        referencedColumns: ['id']
                    },
                ]
            }
            content_search_chunks: {
                Row: {
                    chunk_type: string
                    content_entity_id: string
                    context_text: string | null
                    created_at: string
                    embedding_attempts: number
                    embedding_last_error: string | null
                    embedding_max_attempts: number
                    embedding_next_retry_at: string | null
                    embedding_status: string | null
                    embedding_updated_at: string | null
                    embedding_user_id: string | null
                    id: string
                    metadata: Json
                    model_version: string | null
                    ordinal: number
                    strategy_key: string
                    strategy_version: number
                    text: string | null
                    updated_at: string
                    chunk_text: string | null
                }
                Insert: {
                    chunk_type: string
                    content_entity_id: string
                    context_text?: string | null
                    created_at?: string
                    embedding_attempts?: number
                    embedding_last_error?: string | null
                    embedding_max_attempts?: number
                    embedding_next_retry_at?: string | null
                    embedding_status?: string | null
                    embedding_updated_at?: string | null
                    embedding_user_id?: string | null
                    id?: string
                    metadata?: Json
                    model_version?: string | null
                    ordinal: number
                    strategy_key: string
                    strategy_version: number
                    text?: string | null
                    updated_at?: string
                }
                Update: {
                    chunk_type?: string
                    content_entity_id?: string
                    context_text?: string | null
                    created_at?: string
                    embedding_attempts?: number
                    embedding_last_error?: string | null
                    embedding_max_attempts?: number
                    embedding_next_retry_at?: string | null
                    embedding_status?: string | null
                    embedding_updated_at?: string | null
                    embedding_user_id?: string | null
                    id?: string
                    metadata?: Json
                    model_version?: string | null
                    ordinal?: number
                    strategy_key?: string
                    strategy_version?: number
                    text?: string | null
                    updated_at?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'content_search_chunks_content_entity_id_fkey'
                        columns: ['content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'content_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'content_search_chunks_content_entity_id_fkey'
                        columns: ['content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'ui_e2e_image_enrichment_readiness'
                        referencedColumns: ['content_entity_id']
                    },
                    {
                        foreignKeyName: 'content_search_chunks_embedding_user_id_fkey'
                        columns: ['embedding_user_id']
                        isOneToOne: false
                        referencedRelation: 'user_profiles'
                        referencedColumns: ['id']
                    },
                ]
            }
            content_search_hierarchical_rollout: {
                Row: {
                    created_at: string
                    enabled: boolean
                    user_id: string
                }
                Insert: {
                    created_at?: string
                    enabled?: boolean
                    user_id: string
                }
                Update: {
                    created_at?: string
                    enabled?: boolean
                    user_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'content_search_hierarchical_rollout_user_id_fkey'
                        columns: ['user_id']
                        isOneToOne: true
                        referencedRelation: 'user_profiles'
                        referencedColumns: ['id']
                    },
                ]
            }
            content_search_vector_representatives: {
                Row: {
                    algorithm_version: number
                    cluster_index: number
                    content_entity_id: string
                    created_at: string
                    search_chunk_id: string
                    updated_at: string
                }
                Insert: {
                    algorithm_version?: number
                    cluster_index: number
                    content_entity_id: string
                    created_at?: string
                    search_chunk_id: string
                    updated_at?: string
                }
                Update: {
                    algorithm_version?: number
                    cluster_index?: number
                    content_entity_id?: string
                    created_at?: string
                    search_chunk_id?: string
                    updated_at?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'content_search_vector_representatives_content_entity_id_fkey'
                        columns: ['content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'content_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'content_search_vector_representatives_content_entity_id_fkey'
                        columns: ['content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'ui_e2e_image_enrichment_readiness'
                        referencedColumns: ['content_entity_id']
                    },
                    {
                        foreignKeyName: 'content_search_vector_representatives_search_chunk_id_fkey'
                        columns: ['search_chunk_id']
                        isOneToOne: false
                        referencedRelation: 'content_search_chunks'
                        referencedColumns: ['id']
                    },
                ]
            }
            handoff_destinations: {
                Row: {
                    created_at: string
                    enabled: boolean
                    id: string
                    label: string
                    metadata: Json
                    system_type: string
                    updated_at: string
                    user_id: string
                    webhook_secret_hash: string | null
                    webhook_url: string | null
                }
                Insert: {
                    created_at?: string
                    enabled?: boolean
                    id?: string
                    label: string
                    metadata?: Json
                    system_type: string
                    updated_at?: string
                    user_id: string
                    webhook_secret_hash?: string | null
                    webhook_url?: string | null
                }
                Update: {
                    created_at?: string
                    enabled?: boolean
                    id?: string
                    label?: string
                    metadata?: Json
                    system_type?: string
                    updated_at?: string
                    user_id?: string
                    webhook_secret_hash?: string | null
                    webhook_url?: string | null
                }
                Relationships: []
            }
            handoffs: {
                Row: {
                    created_at: string
                    description_markdown: string
                    destination_id: string | null
                    execution_agent_id: string
                    external_task_id: string | null
                    external_task_provider: string | null
                    external_task_registered_at: string | null
                    external_task_url: string | null
                    extraction_error: string | null
                    extraction_metadata: Json
                    extraction_status: string
                    id: string
                    last_webhook_attempt_at: string | null
                    last_webhook_error: string | null
                    preparation_attempt_count: number
                    preparation_job_status: string
                    preparation_last_error: string | null
                    preparation_lease_expires_at: string | null
                    processed_at: string | null
                    processing_error: string | null
                    processing_metadata: Json
                    processing_started_at: string | null
                    processing_target: string | null
                    processing_type: string | null
                    ready_at: string | null
                    reference_content_entity_ids: string[]
                    requested_destination_text: string | null
                    status: string
                    target_app_id: string | null
                    task_mode: string
                    thread: Json
                    timing_text: string | null
                    title: string
                    updated_at: string
                    user_id: string
                }
                Insert: {
                    created_at?: string
                    description_markdown?: string
                    destination_id?: string | null
                    execution_agent_id: string
                    external_task_id?: string | null
                    external_task_provider?: string | null
                    external_task_registered_at?: string | null
                    external_task_url?: string | null
                    extraction_error?: string | null
                    extraction_metadata?: Json
                    extraction_status?: string
                    id?: string
                    last_webhook_attempt_at?: string | null
                    last_webhook_error?: string | null
                    preparation_attempt_count?: number
                    preparation_job_status?: string
                    preparation_last_error?: string | null
                    preparation_lease_expires_at?: string | null
                    processed_at?: string | null
                    processing_error?: string | null
                    processing_metadata?: Json
                    processing_started_at?: string | null
                    processing_target?: string | null
                    processing_type?: string | null
                    ready_at?: string | null
                    reference_content_entity_ids?: string[]
                    requested_destination_text?: string | null
                    status?: string
                    target_app_id?: string | null
                    task_mode: string
                    thread: Json
                    timing_text?: string | null
                    title: string
                    updated_at?: string
                    user_id: string
                }
                Update: {
                    created_at?: string
                    description_markdown?: string
                    destination_id?: string | null
                    execution_agent_id?: string
                    external_task_id?: string | null
                    external_task_provider?: string | null
                    external_task_registered_at?: string | null
                    external_task_url?: string | null
                    extraction_error?: string | null
                    extraction_metadata?: Json
                    extraction_status?: string
                    id?: string
                    last_webhook_attempt_at?: string | null
                    last_webhook_error?: string | null
                    preparation_attempt_count?: number
                    preparation_job_status?: string
                    preparation_last_error?: string | null
                    preparation_lease_expires_at?: string | null
                    processed_at?: string | null
                    processing_error?: string | null
                    processing_metadata?: Json
                    processing_started_at?: string | null
                    processing_target?: string | null
                    processing_type?: string | null
                    ready_at?: string | null
                    reference_content_entity_ids?: string[]
                    requested_destination_text?: string | null
                    status?: string
                    target_app_id?: string | null
                    task_mode?: string
                    thread?: Json
                    timing_text?: string | null
                    title?: string
                    updated_at?: string
                    user_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'handoffs_destination_id_fkey'
                        columns: ['destination_id']
                        isOneToOne: false
                        referencedRelation: 'handoff_destinations'
                        referencedColumns: ['id']
                    },
                ]
            }
            instance_memex_services: {
                Row: {
                    credential_kind: string
                    id: boolean
                    token_ciphertext: string
                    token_iv: string
                }
                Insert: {
                    credential_kind?: string
                    id?: boolean
                    token_ciphertext: string
                    token_iv: string
                }
                Update: {
                    credential_kind?: string
                    id?: boolean
                    token_ciphertext?: string
                    token_iv?: string
                }
                Relationships: []
            }
            mcp_oauth_access_tokens: {
                Row: {
                    client_id: string
                    created_at: string
                    expires_at: string
                    family_id: string | null
                    resource: string
                    revoked_at: string | null
                    scope: string
                    token_hash: string
                    user_id: string
                }
                Insert: {
                    client_id: string
                    created_at?: string
                    expires_at: string
                    family_id?: string | null
                    resource: string
                    revoked_at?: string | null
                    scope: string
                    token_hash: string
                    user_id: string
                }
                Update: {
                    client_id?: string
                    created_at?: string
                    expires_at?: string
                    family_id?: string | null
                    resource?: string
                    revoked_at?: string | null
                    scope?: string
                    token_hash?: string
                    user_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'mcp_oauth_access_tokens_client_id_fkey'
                        columns: ['client_id']
                        isOneToOne: false
                        referencedRelation: 'mcp_oauth_clients'
                        referencedColumns: ['client_id']
                    },
                    {
                        foreignKeyName: 'mcp_oauth_access_tokens_user_id_fkey'
                        columns: ['user_id']
                        isOneToOne: false
                        referencedRelation: 'user_profiles'
                        referencedColumns: ['id']
                    },
                ]
            }
            mcp_oauth_authorization_codes: {
                Row: {
                    client_id: string
                    code_challenge: string
                    code_challenge_method: string
                    code_hash: string
                    consumed_at: string | null
                    created_at: string
                    expires_at: string
                    redirect_uri: string
                    resource: string
                    scope: string
                    user_id: string
                }
                Insert: {
                    client_id: string
                    code_challenge: string
                    code_challenge_method: string
                    code_hash: string
                    consumed_at?: string | null
                    created_at?: string
                    expires_at: string
                    redirect_uri: string
                    resource: string
                    scope: string
                    user_id: string
                }
                Update: {
                    client_id?: string
                    code_challenge?: string
                    code_challenge_method?: string
                    code_hash?: string
                    consumed_at?: string | null
                    created_at?: string
                    expires_at?: string
                    redirect_uri?: string
                    resource?: string
                    scope?: string
                    user_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'mcp_oauth_authorization_codes_client_id_fkey'
                        columns: ['client_id']
                        isOneToOne: false
                        referencedRelation: 'mcp_oauth_clients'
                        referencedColumns: ['client_id']
                    },
                    {
                        foreignKeyName: 'mcp_oauth_authorization_codes_user_id_fkey'
                        columns: ['user_id']
                        isOneToOne: false
                        referencedRelation: 'user_profiles'
                        referencedColumns: ['id']
                    },
                ]
            }
            mcp_oauth_clients: {
                Row: {
                    client_id: string
                    client_name: string
                    created_at: string
                    disabled_at: string | null
                    grant_types: string[]
                    metadata: Json
                    redirect_uris: string[]
                    response_types: string[]
                    scope: string
                    token_endpoint_auth_method: string
                    updated_at: string
                }
                Insert: {
                    client_id: string
                    client_name: string
                    created_at?: string
                    disabled_at?: string | null
                    grant_types?: string[]
                    metadata?: Json
                    redirect_uris: string[]
                    response_types?: string[]
                    scope?: string
                    token_endpoint_auth_method?: string
                    updated_at?: string
                }
                Update: {
                    client_id?: string
                    client_name?: string
                    created_at?: string
                    disabled_at?: string | null
                    grant_types?: string[]
                    metadata?: Json
                    redirect_uris?: string[]
                    response_types?: string[]
                    scope?: string
                    token_endpoint_auth_method?: string
                    updated_at?: string
                }
                Relationships: []
            }
            mcp_oauth_consents: {
                Row: {
                    client_id: string
                    granted_at: string
                    resource: string
                    scope: string
                    user_id: string
                }
                Insert: {
                    client_id: string
                    granted_at?: string
                    resource: string
                    scope: string
                    user_id: string
                }
                Update: {
                    client_id?: string
                    granted_at?: string
                    resource?: string
                    scope?: string
                    user_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'mcp_oauth_consents_client_id_fkey'
                        columns: ['client_id']
                        isOneToOne: false
                        referencedRelation: 'mcp_oauth_clients'
                        referencedColumns: ['client_id']
                    },
                    {
                        foreignKeyName: 'mcp_oauth_consents_user_id_fkey'
                        columns: ['user_id']
                        isOneToOne: false
                        referencedRelation: 'user_profiles'
                        referencedColumns: ['id']
                    },
                ]
            }
            mcp_oauth_refresh_tokens: {
                Row: {
                    client_id: string
                    created_at: string
                    expires_at: string
                    family_id: string
                    replacement_token_hash: string | null
                    resource: string
                    revoked_at: string | null
                    rotated_at: string | null
                    scope: string
                    token_hash: string
                    user_id: string
                }
                Insert: {
                    client_id: string
                    created_at?: string
                    expires_at: string
                    family_id?: string
                    replacement_token_hash?: string | null
                    resource: string
                    revoked_at?: string | null
                    rotated_at?: string | null
                    scope: string
                    token_hash: string
                    user_id: string
                }
                Update: {
                    client_id?: string
                    created_at?: string
                    expires_at?: string
                    family_id?: string
                    replacement_token_hash?: string | null
                    resource?: string
                    revoked_at?: string | null
                    rotated_at?: string | null
                    scope?: string
                    token_hash?: string
                    user_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'mcp_oauth_refresh_tokens_client_id_fkey'
                        columns: ['client_id']
                        isOneToOne: false
                        referencedRelation: 'mcp_oauth_clients'
                        referencedColumns: ['client_id']
                    },
                    {
                        foreignKeyName: 'mcp_oauth_refresh_tokens_replacement_token_hash_fkey'
                        columns: ['replacement_token_hash']
                        isOneToOne: false
                        referencedRelation: 'mcp_oauth_refresh_tokens'
                        referencedColumns: ['token_hash']
                    },
                    {
                        foreignKeyName: 'mcp_oauth_refresh_tokens_user_id_fkey'
                        columns: ['user_id']
                        isOneToOne: false
                        referencedRelation: 'user_profiles'
                        referencedColumns: ['id']
                    },
                ]
            }
            media_transcriptions: {
                Row: {
                    created_at: string
                    data: Json
                    id: string
                    identifiers: string[]
                    updated_at: string
                }
                Insert: {
                    created_at?: string
                    data: Json
                    id: string
                    identifiers: string[]
                    updated_at?: string
                }
                Update: {
                    created_at?: string
                    data?: Json
                    id?: string
                    identifiers?: string[]
                    updated_at?: string
                }
                Relationships: []
            }
            model_credit_accounts: {
                Row: {
                    available_micros: number
                    created_at: string
                    deficit_micros: number
                    reserved_micros: number
                    updated_at: string
                    user_id: string
                }
                Insert: {
                    available_micros?: number
                    created_at?: string
                    deficit_micros?: number
                    reserved_micros?: number
                    updated_at?: string
                    user_id: string
                }
                Update: {
                    available_micros?: number
                    created_at?: string
                    deficit_micros?: number
                    reserved_micros?: number
                    updated_at?: string
                    user_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'model_credit_accounts_user_id_fkey'
                        columns: ['user_id']
                        isOneToOne: true
                        referencedRelation: 'user_profiles'
                        referencedColumns: ['id']
                    },
                ]
            }
            model_credit_funding_lots: {
                Row: {
                    amount_micros: number
                    available_micros_granted: number
                    created_at: string
                    funding_key: string
                    id: string
                    metadata: Json
                    provider: string
                    provider_payment_id: string | null
                    remaining_micros: number
                    reversal_deficit_micros: number
                    reversed_micros: number
                    status: string
                    updated_at: string
                    user_id: string
                }
                Insert: {
                    amount_micros: number
                    available_micros_granted: number
                    created_at?: string
                    funding_key: string
                    id?: string
                    metadata?: Json
                    provider: string
                    provider_payment_id?: string | null
                    remaining_micros: number
                    reversal_deficit_micros?: number
                    reversed_micros?: number
                    status?: string
                    updated_at?: string
                    user_id: string
                }
                Update: {
                    amount_micros?: number
                    available_micros_granted?: number
                    created_at?: string
                    funding_key?: string
                    id?: string
                    metadata?: Json
                    provider?: string
                    provider_payment_id?: string | null
                    remaining_micros?: number
                    reversal_deficit_micros?: number
                    reversed_micros?: number
                    status?: string
                    updated_at?: string
                    user_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'model_credit_funding_lots_user_id_fkey'
                        columns: ['user_id']
                        isOneToOne: false
                        referencedRelation: 'user_profiles'
                        referencedColumns: ['id']
                    },
                ]
            }
            model_credit_funding_reversals: {
                Row: {
                    created_at: string
                    cumulative_reversed_micros: number
                    funding_lot_id: string
                    id: string
                    reason: string
                    reversal_key: string
                    updated_at: string
                }
                Insert: {
                    created_at?: string
                    cumulative_reversed_micros?: number
                    funding_lot_id: string
                    id?: string
                    reason: string
                    reversal_key: string
                    updated_at?: string
                }
                Update: {
                    created_at?: string
                    cumulative_reversed_micros?: number
                    funding_lot_id?: string
                    id?: string
                    reason?: string
                    reversal_key?: string
                    updated_at?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'model_credit_funding_reversals_funding_lot_id_fkey'
                        columns: ['funding_lot_id']
                        isOneToOne: false
                        referencedRelation: 'model_credit_funding_lots'
                        referencedColumns: ['id']
                    },
                ]
            }
            model_credit_ledger_entries: {
                Row: {
                    action_authorization_id: string | null
                    available_delta_micros: number
                    created_at: string
                    deficit_delta_micros: number
                    entry_type: string
                    funding_lot_id: string | null
                    id: string
                    idempotency_key: string
                    invocation_id: string | null
                    metadata: Json
                    reserved_delta_micros: number
                    user_id: string
                }
                Insert: {
                    action_authorization_id?: string | null
                    available_delta_micros?: number
                    created_at?: string
                    deficit_delta_micros?: number
                    entry_type: string
                    funding_lot_id?: string | null
                    id?: string
                    idempotency_key: string
                    invocation_id?: string | null
                    metadata?: Json
                    reserved_delta_micros?: number
                    user_id: string
                }
                Update: {
                    action_authorization_id?: string | null
                    available_delta_micros?: number
                    created_at?: string
                    deficit_delta_micros?: number
                    entry_type?: string
                    funding_lot_id?: string | null
                    id?: string
                    idempotency_key?: string
                    invocation_id?: string | null
                    metadata?: Json
                    reserved_delta_micros?: number
                    user_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'model_credit_ledger_entries_action_authorization_id_fkey'
                        columns: ['action_authorization_id']
                        isOneToOne: false
                        referencedRelation: 'ai_action_authorizations'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'model_credit_ledger_entries_funding_lot_id_fkey'
                        columns: ['funding_lot_id']
                        isOneToOne: false
                        referencedRelation: 'model_credit_funding_lots'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'model_credit_ledger_entries_user_id_fkey'
                        columns: ['user_id']
                        isOneToOne: false
                        referencedRelation: 'user_profiles'
                        referencedColumns: ['id']
                    },
                ]
            }
            model_provider_credentials: {
                Row: {
                    api_key_ciphertext: string
                    api_key_iv: string
                    created_at: string
                    id: string
                    invalidated_at: string | null
                    key_hint: string | null
                    last_error_message: string | null
                    provider: string
                    status: string
                    updated_at: string
                    user_id: string
                    validated_at: string | null
                }
                Insert: {
                    api_key_ciphertext: string
                    api_key_iv: string
                    created_at?: string
                    id?: string
                    invalidated_at?: string | null
                    key_hint?: string | null
                    last_error_message?: string | null
                    provider: string
                    status?: string
                    updated_at?: string
                    user_id: string
                    validated_at?: string | null
                }
                Update: {
                    api_key_ciphertext?: string
                    api_key_iv?: string
                    created_at?: string
                    id?: string
                    invalidated_at?: string | null
                    key_hint?: string | null
                    last_error_message?: string | null
                    provider?: string
                    status?: string
                    updated_at?: string
                    user_id?: string
                    validated_at?: string | null
                }
                Relationships: [
                    {
                        foreignKeyName: 'model_provider_credentials_user_id_fkey'
                        columns: ['user_id']
                        isOneToOne: false
                        referencedRelation: 'user_profiles'
                        referencedColumns: ['id']
                    },
                ]
            }
            named_entities: {
                Row: {
                    canonical_name: string
                    created_at: string
                    description: string | null
                    disambiguation_hint: string | null
                    id: string
                    kind: string
                    updated_at: string
                }
                Insert: {
                    canonical_name: string
                    created_at?: string
                    description?: string | null
                    disambiguation_hint?: string | null
                    id?: string
                    kind: string
                    updated_at?: string
                }
                Update: {
                    canonical_name?: string
                    created_at?: string
                    description?: string | null
                    disambiguation_hint?: string | null
                    id?: string
                    kind?: string
                    updated_at?: string
                }
                Relationships: []
            }
            named_entity_aliases: {
                Row: {
                    alias: string
                    created_at: string
                    extraction_certainty: string
                    id: string
                    is_primary: boolean
                    named_entity_id: string
                    normalized_alias: string
                    updated_at: string
                }
                Insert: {
                    alias: string
                    created_at?: string
                    extraction_certainty?: string
                    id?: string
                    is_primary?: boolean
                    named_entity_id: string
                    normalized_alias: string
                    updated_at?: string
                }
                Update: {
                    alias?: string
                    created_at?: string
                    extraction_certainty?: string
                    id?: string
                    is_primary?: boolean
                    named_entity_id?: string
                    normalized_alias?: string
                    updated_at?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'named_entity_aliases_named_entity_id_fkey'
                        columns: ['named_entity_id']
                        isOneToOne: false
                        referencedRelation: 'named_entities'
                        referencedColumns: ['id']
                    },
                ]
            }
            named_entity_extraction_batch_jobs: {
                Row: {
                    attempts: number
                    batch_index: number
                    content_entity_id: string
                    created_at: string
                    finished_at: string | null
                    id: string
                    last_error: string | null
                    max_attempts: number
                    next_retry_at: string | null
                    parent_job_id: string
                    started_at: string | null
                    status: string
                    units: Json
                    updated_at: string
                    user_id: string
                }
                Insert: {
                    attempts?: number
                    batch_index: number
                    content_entity_id: string
                    created_at?: string
                    finished_at?: string | null
                    id?: string
                    last_error?: string | null
                    max_attempts?: number
                    next_retry_at?: string | null
                    parent_job_id: string
                    started_at?: string | null
                    status?: string
                    units?: Json
                    updated_at?: string
                    user_id: string
                }
                Update: {
                    attempts?: number
                    batch_index?: number
                    content_entity_id?: string
                    created_at?: string
                    finished_at?: string | null
                    id?: string
                    last_error?: string | null
                    max_attempts?: number
                    next_retry_at?: string | null
                    parent_job_id?: string
                    started_at?: string | null
                    status?: string
                    units?: Json
                    updated_at?: string
                    user_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'named_entity_extraction_batch_jobs_content_entity_id_fkey'
                        columns: ['content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'content_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'named_entity_extraction_batch_jobs_content_entity_id_fkey'
                        columns: ['content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'ui_e2e_image_enrichment_readiness'
                        referencedColumns: ['content_entity_id']
                    },
                    {
                        foreignKeyName: 'named_entity_extraction_batch_jobs_parent_job_id_fkey'
                        columns: ['parent_job_id']
                        isOneToOne: false
                        referencedRelation: 'named_entity_indexing_jobs'
                        referencedColumns: ['id']
                    },
                ]
            }
            named_entity_feedback: {
                Row: {
                    content_entity_id: string
                    created_at: string
                    details: string | null
                    feedback_type: string
                    id: string
                    named_entity_id: string
                    user_id: string
                    user_library_id: string
                }
                Insert: {
                    content_entity_id: string
                    created_at?: string
                    details?: string | null
                    feedback_type: string
                    id?: string
                    named_entity_id: string
                    user_id: string
                    user_library_id: string
                }
                Update: {
                    content_entity_id?: string
                    created_at?: string
                    details?: string | null
                    feedback_type?: string
                    id?: string
                    named_entity_id?: string
                    user_id?: string
                    user_library_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'named_entity_feedback_content_entity_id_fkey'
                        columns: ['content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'content_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'named_entity_feedback_content_entity_id_fkey'
                        columns: ['content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'ui_e2e_image_enrichment_readiness'
                        referencedColumns: ['content_entity_id']
                    },
                    {
                        foreignKeyName: 'named_entity_feedback_named_entity_id_fkey'
                        columns: ['named_entity_id']
                        isOneToOne: false
                        referencedRelation: 'named_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'named_entity_feedback_user_library_id_fkey'
                        columns: ['user_library_id']
                        isOneToOne: false
                        referencedRelation: 'user_content_entities'
                        referencedColumns: ['id']
                    },
                ]
            }
            named_entity_indexing_jobs: {
                Row: {
                    attempts: number
                    created_at: string
                    entity_id: string
                    extraction_finished_at: string | null
                    extraction_started_at: string | null
                    finished_at: string | null
                    id: string
                    indexing_generation_id: string
                    last_error: string | null
                    max_attempts: number
                    next_retry_at: string | null
                    resolution_finished_at: string | null
                    resolution_started_at: string | null
                    started_at: string | null
                    status: string
                    updated_at: string
                    user_id: string
                }
                Insert: {
                    attempts?: number
                    created_at?: string
                    entity_id: string
                    extraction_finished_at?: string | null
                    extraction_started_at?: string | null
                    finished_at?: string | null
                    id?: string
                    indexing_generation_id: string
                    last_error?: string | null
                    max_attempts?: number
                    next_retry_at?: string | null
                    resolution_finished_at?: string | null
                    resolution_started_at?: string | null
                    started_at?: string | null
                    status?: string
                    updated_at?: string
                    user_id: string
                }
                Update: {
                    attempts?: number
                    created_at?: string
                    entity_id?: string
                    extraction_finished_at?: string | null
                    extraction_started_at?: string | null
                    finished_at?: string | null
                    id?: string
                    indexing_generation_id?: string
                    last_error?: string | null
                    max_attempts?: number
                    next_retry_at?: string | null
                    resolution_finished_at?: string | null
                    resolution_started_at?: string | null
                    started_at?: string | null
                    status?: string
                    updated_at?: string
                    user_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'named_entity_indexing_jobs_entity_id_fkey'
                        columns: ['entity_id']
                        isOneToOne: false
                        referencedRelation: 'content_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'named_entity_indexing_jobs_entity_id_fkey'
                        columns: ['entity_id']
                        isOneToOne: false
                        referencedRelation: 'ui_e2e_image_enrichment_readiness'
                        referencedColumns: ['content_entity_id']
                    },
                ]
            }
            named_entity_skipped_mentions: {
                Row: {
                    candidate_named_entity_ids: string[]
                    content_entity_id: string
                    created_at: string
                    extraction_certainty: string
                    id: string
                    indexing_generation_id: string | null
                    kind: string
                    mention_text: string
                    normalized_mention: string
                    resolver_rationale: string | null
                    search_chunk_id: string | null
                    selector_content_entity_id: string | null
                    skip_reason: string
                }
                Insert: {
                    candidate_named_entity_ids?: string[]
                    content_entity_id: string
                    created_at?: string
                    extraction_certainty?: string
                    id?: string
                    indexing_generation_id?: string | null
                    kind: string
                    mention_text: string
                    normalized_mention: string
                    resolver_rationale?: string | null
                    search_chunk_id?: string | null
                    selector_content_entity_id?: string | null
                    skip_reason: string
                }
                Update: {
                    candidate_named_entity_ids?: string[]
                    content_entity_id?: string
                    created_at?: string
                    extraction_certainty?: string
                    id?: string
                    indexing_generation_id?: string | null
                    kind?: string
                    mention_text?: string
                    normalized_mention?: string
                    resolver_rationale?: string | null
                    search_chunk_id?: string | null
                    selector_content_entity_id?: string | null
                    skip_reason?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'named_entity_skipped_mentions_content_entity_id_fkey'
                        columns: ['content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'content_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'named_entity_skipped_mentions_content_entity_id_fkey'
                        columns: ['content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'ui_e2e_image_enrichment_readiness'
                        referencedColumns: ['content_entity_id']
                    },
                    {
                        foreignKeyName: 'named_entity_skipped_mentions_search_chunk_id_fkey'
                        columns: ['search_chunk_id']
                        isOneToOne: false
                        referencedRelation: 'content_search_chunks'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'named_entity_skipped_mentions_selector_content_entity_id_fkey'
                        columns: ['selector_content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'content_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'named_entity_skipped_mentions_selector_content_entity_id_fkey'
                        columns: ['selector_content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'ui_e2e_image_enrichment_readiness'
                        referencedColumns: ['content_entity_id']
                    },
                ]
            }
            named_entity_staged_mentions: {
                Row: {
                    batch_job_id: string
                    canonical_name_guess: string
                    content_entity_id: string
                    created_at: string
                    extraction_certainty: string
                    id: string
                    kind: string
                    mention_text: string
                    normalized_mention: string
                    parent_job_id: string
                    search_chunk_id: string | null
                    selector_content_entity_id: string | null
                    unit_id: string
                }
                Insert: {
                    batch_job_id: string
                    canonical_name_guess: string
                    content_entity_id: string
                    created_at?: string
                    extraction_certainty: string
                    id?: string
                    kind: string
                    mention_text: string
                    normalized_mention: string
                    parent_job_id: string
                    search_chunk_id?: string | null
                    selector_content_entity_id?: string | null
                    unit_id: string
                }
                Update: {
                    batch_job_id?: string
                    canonical_name_guess?: string
                    content_entity_id?: string
                    created_at?: string
                    extraction_certainty?: string
                    id?: string
                    kind?: string
                    mention_text?: string
                    normalized_mention?: string
                    parent_job_id?: string
                    search_chunk_id?: string | null
                    selector_content_entity_id?: string | null
                    unit_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'named_entity_staged_mentions_batch_job_id_fkey'
                        columns: ['batch_job_id']
                        isOneToOne: false
                        referencedRelation: 'named_entity_extraction_batch_jobs'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'named_entity_staged_mentions_content_entity_id_fkey'
                        columns: ['content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'content_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'named_entity_staged_mentions_content_entity_id_fkey'
                        columns: ['content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'ui_e2e_image_enrichment_readiness'
                        referencedColumns: ['content_entity_id']
                    },
                    {
                        foreignKeyName: 'named_entity_staged_mentions_parent_job_id_fkey'
                        columns: ['parent_job_id']
                        isOneToOne: false
                        referencedRelation: 'named_entity_indexing_jobs'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'named_entity_staged_mentions_search_chunk_id_fkey'
                        columns: ['search_chunk_id']
                        isOneToOne: false
                        referencedRelation: 'content_search_chunks'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'named_entity_staged_mentions_selector_content_entity_id_fkey'
                        columns: ['selector_content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'content_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'named_entity_staged_mentions_selector_content_entity_id_fkey'
                        columns: ['selector_content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'ui_e2e_image_enrichment_readiness'
                        referencedColumns: ['content_entity_id']
                    },
                ]
            }
            openrouter_models: {
                Row: {
                    benchmark_elo: number | null
                    context_window_tokens: number | null
                    created_at: string
                    id: string
                    input_modalities: string[]
                    input_price_per_million: number
                    is_available: boolean
                    name: string
                    output_modalities: string[]
                    output_price_per_million: number
                    popularity_rank: number | null
                    provider: string
                    raw_metadata: Json
                    refreshed_at: string
                    release_date_unix_seconds: number | null
                    supports_thinking: boolean
                    supports_tools: boolean
                    updated_at: string
                }
                Insert: {
                    benchmark_elo?: number | null
                    context_window_tokens?: number | null
                    created_at?: string
                    id: string
                    input_modalities?: string[]
                    input_price_per_million?: number
                    is_available?: boolean
                    name: string
                    output_modalities?: string[]
                    output_price_per_million?: number
                    popularity_rank?: number | null
                    provider: string
                    raw_metadata?: Json
                    refreshed_at?: string
                    release_date_unix_seconds?: number | null
                    supports_thinking?: boolean
                    supports_tools?: boolean
                    updated_at?: string
                }
                Update: {
                    benchmark_elo?: number | null
                    context_window_tokens?: number | null
                    created_at?: string
                    id?: string
                    input_modalities?: string[]
                    input_price_per_million?: number
                    is_available?: boolean
                    name?: string
                    output_modalities?: string[]
                    output_price_per_million?: number
                    popularity_rank?: number | null
                    provider?: string
                    raw_metadata?: Json
                    refreshed_at?: string
                    release_date_unix_seconds?: number | null
                    supports_thinking?: boolean
                    supports_tools?: boolean
                    updated_at?: string
                }
                Relationships: []
            }
            pdf_document_pages: {
                Row: {
                    content_entity_id: string
                    created_at: string
                    id: string
                    page_number: number
                    text: string
                    updated_at: string
                }
                Insert: {
                    content_entity_id: string
                    created_at?: string
                    id?: string
                    page_number: number
                    text?: string
                    updated_at?: string
                }
                Update: {
                    content_entity_id?: string
                    created_at?: string
                    id?: string
                    page_number?: number
                    text?: string
                    updated_at?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'pdf_document_pages_content_entity_id_fkey'
                        columns: ['content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'content_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'pdf_document_pages_content_entity_id_fkey'
                        columns: ['content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'ui_e2e_image_enrichment_readiness'
                        referencedColumns: ['content_entity_id']
                    },
                ]
            }
            pdf_embedding_jobs: {
                Row: {
                    attempts: number
                    batch_limit: number
                    chunk_index_start: number
                    created_at: string
                    entity_id: string
                    finished_at: string | null
                    id: string
                    last_error: string | null
                    max_attempts: number
                    next_retry_at: string | null
                    started_at: string | null
                    status: string
                    updated_at: string
                    user_id: string | null
                }
                Insert: {
                    attempts?: number
                    batch_limit: number
                    chunk_index_start: number
                    created_at?: string
                    entity_id: string
                    finished_at?: string | null
                    id?: string
                    last_error?: string | null
                    max_attempts?: number
                    next_retry_at?: string | null
                    started_at?: string | null
                    status?: string
                    updated_at?: string
                    user_id?: string | null
                }
                Update: {
                    attempts?: number
                    batch_limit?: number
                    chunk_index_start?: number
                    created_at?: string
                    entity_id?: string
                    finished_at?: string | null
                    id?: string
                    last_error?: string | null
                    max_attempts?: number
                    next_retry_at?: string | null
                    started_at?: string | null
                    status?: string
                    updated_at?: string
                    user_id?: string | null
                }
                Relationships: [
                    {
                        foreignKeyName: 'pdf_embedding_jobs_entity_id_fkey'
                        columns: ['entity_id']
                        isOneToOne: false
                        referencedRelation: 'content_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'pdf_embedding_jobs_entity_id_fkey'
                        columns: ['entity_id']
                        isOneToOne: false
                        referencedRelation: 'ui_e2e_image_enrichment_readiness'
                        referencedColumns: ['content_entity_id']
                    },
                    {
                        foreignKeyName: 'pdf_embedding_jobs_user_id_fkey'
                        columns: ['user_id']
                        isOneToOne: false
                        referencedRelation: 'user_profiles'
                        referencedColumns: ['id']
                    },
                ]
            }
            pdf_ingestion_jobs: {
                Row: {
                    content_entity_id: string
                    created_at: string
                    error_message: string | null
                    finished_at: string | null
                    id: string
                    include_extracted_images: boolean
                    model: string
                    options: Json
                    processed_pages: number
                    source_storage_path: string
                    started_at: string | null
                    status: string
                    total_pages: number
                    transcription_prompt: string
                    updated_at: string
                    usage: Json
                    user_id: string
                }
                Insert: {
                    content_entity_id: string
                    created_at?: string
                    error_message?: string | null
                    finished_at?: string | null
                    id?: string
                    include_extracted_images?: boolean
                    model: string
                    options?: Json
                    processed_pages?: number
                    source_storage_path: string
                    started_at?: string | null
                    status?: string
                    total_pages?: number
                    transcription_prompt: string
                    updated_at?: string
                    usage?: Json
                    user_id: string
                }
                Update: {
                    content_entity_id?: string
                    created_at?: string
                    error_message?: string | null
                    finished_at?: string | null
                    id?: string
                    include_extracted_images?: boolean
                    model?: string
                    options?: Json
                    processed_pages?: number
                    source_storage_path?: string
                    started_at?: string | null
                    status?: string
                    total_pages?: number
                    transcription_prompt?: string
                    updated_at?: string
                    usage?: Json
                    user_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'pdf_ingestion_jobs_content_entity_id_fkey'
                        columns: ['content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'content_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'pdf_ingestion_jobs_content_entity_id_fkey'
                        columns: ['content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'ui_e2e_image_enrichment_readiness'
                        referencedColumns: ['content_entity_id']
                    },
                ]
            }
            pdf_ingestion_page_jobs: {
                Row: {
                    attempts: number
                    content_entity_id: string
                    created_at: string
                    finished_at: string | null
                    id: string
                    ingestion_job_id: string
                    last_error: string | null
                    max_attempts: number
                    next_retry_at: string | null
                    page_number: number
                    started_at: string | null
                    status: string
                    updated_at: string
                }
                Insert: {
                    attempts?: number
                    content_entity_id: string
                    created_at?: string
                    finished_at?: string | null
                    id?: string
                    ingestion_job_id: string
                    last_error?: string | null
                    max_attempts?: number
                    next_retry_at?: string | null
                    page_number: number
                    started_at?: string | null
                    status?: string
                    updated_at?: string
                }
                Update: {
                    attempts?: number
                    content_entity_id?: string
                    created_at?: string
                    finished_at?: string | null
                    id?: string
                    ingestion_job_id?: string
                    last_error?: string | null
                    max_attempts?: number
                    next_retry_at?: string | null
                    page_number?: number
                    started_at?: string | null
                    status?: string
                    updated_at?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'pdf_ingestion_page_jobs_content_entity_id_fkey'
                        columns: ['content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'content_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'pdf_ingestion_page_jobs_content_entity_id_fkey'
                        columns: ['content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'ui_e2e_image_enrichment_readiness'
                        referencedColumns: ['content_entity_id']
                    },
                    {
                        foreignKeyName: 'pdf_ingestion_page_jobs_ingestion_job_id_fkey'
                        columns: ['ingestion_job_id']
                        isOneToOne: false
                        referencedRelation: 'pdf_ingestion_jobs'
                        referencedColumns: ['id']
                    },
                ]
            }
            pdf_page_assets: {
                Row: {
                    asset_type: string
                    byte_length: number | null
                    content_entity_id: string
                    created_at: string
                    height: number | null
                    id: string
                    metadata: Json
                    mime_type: string
                    page_number: number
                    storage_path: string
                    updated_at: string
                    width: number | null
                }
                Insert: {
                    asset_type: string
                    byte_length?: number | null
                    content_entity_id: string
                    created_at?: string
                    height?: number | null
                    id?: string
                    metadata?: Json
                    mime_type?: string
                    page_number: number
                    storage_path: string
                    updated_at?: string
                    width?: number | null
                }
                Update: {
                    asset_type?: string
                    byte_length?: number | null
                    content_entity_id?: string
                    created_at?: string
                    height?: number | null
                    id?: string
                    metadata?: Json
                    mime_type?: string
                    page_number?: number
                    storage_path?: string
                    updated_at?: string
                    width?: number | null
                }
                Relationships: [
                    {
                        foreignKeyName: 'pdf_page_assets_content_entity_id_fkey'
                        columns: ['content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'content_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'pdf_page_assets_content_entity_id_fkey'
                        columns: ['content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'ui_e2e_image_enrichment_readiness'
                        referencedColumns: ['content_entity_id']
                    },
                ]
            }
            qdrant_named_entity_alias_sync_queue: {
                Row: {
                    alias_id: string
                    revision: number
                    updated_at: string
                }
                Insert: {
                    alias_id: string
                    revision?: number
                    updated_at?: string
                }
                Update: {
                    alias_id?: string
                    revision?: number
                    updated_at?: string
                }
                Relationships: []
            }
            qdrant_named_entity_alias_sync_state: {
                Row: {
                    backfill_completed_at: string | null
                    backfill_cursor: string | null
                    id: boolean
                    updated_at: string
                }
                Insert: {
                    backfill_completed_at?: string | null
                    backfill_cursor?: string | null
                    id?: boolean
                    updated_at?: string
                }
                Update: {
                    backfill_completed_at?: string | null
                    backfill_cursor?: string | null
                    id?: boolean
                    updated_at?: string
                }
                Relationships: []
            }
            qdrant_search_sync_queue: {
                Row: {
                    attempts: number
                    available_at: string
                    claim_id: string | null
                    claim_revision: number | null
                    claimed_at: string | null
                    content_id: string
                    content_revision: number | null
                    indexed_revision: number
                    last_error: string | null
                    revision: number
                    updated_at: string
                    write_started: boolean
                }
                Insert: {
                    attempts?: number
                    available_at?: string
                    claim_id?: string | null
                    claim_revision?: number | null
                    claimed_at?: string | null
                    content_id: string
                    content_revision?: number | null
                    indexed_revision?: number
                    last_error?: string | null
                    revision?: number
                    updated_at?: string
                    write_started?: boolean
                }
                Update: {
                    attempts?: number
                    available_at?: string
                    claim_id?: string | null
                    claim_revision?: number | null
                    claimed_at?: string | null
                    content_id?: string
                    content_revision?: number | null
                    indexed_revision?: number
                    last_error?: string | null
                    revision?: number
                    updated_at?: string
                    write_started?: boolean
                }
                Relationships: []
            }
            qdrant_search_sync_settings: {
                Row: {
                    backfill_completed_revision: number
                    backfill_cursor: string | null
                    backfill_requested_at: string | null
                    backfill_revision: number
                    full_corpus: boolean
                    id: boolean
                    sync_target: string | null
                }
                Insert: {
                    backfill_completed_revision?: number
                    backfill_cursor?: string | null
                    backfill_requested_at?: string | null
                    backfill_revision?: number
                    full_corpus?: boolean
                    id?: boolean
                    sync_target?: string | null
                }
                Update: {
                    backfill_completed_revision?: number
                    backfill_cursor?: string | null
                    backfill_requested_at?: string | null
                    backfill_revision?: number
                    full_corpus?: boolean
                    id?: boolean
                    sync_target?: string | null
                }
                Relationships: []
            }
            qdrant_search_sync_users: {
                Row: {
                    user_id: string
                }
                Insert: {
                    user_id: string
                }
                Update: {
                    user_id?: string
                }
                Relationships: []
            }
            search_performance_events: {
                Row: {
                    active_filter_kinds: string[]
                    changed_filter_kinds: string[]
                    client_continent: string | null
                    client_country: string | null
                    complete_ms: number | null
                    first_results_ms: number | null
                    hydrated_painted_ms: number | null
                    id: string
                    is_filtered: boolean
                    mode: string
                    occurred_at: string
                    outcome: string
                    page_number: number | null
                    page_offset: number
                    page_was_hidden: boolean
                    path: string
                    platform: string
                    recorded_at: string
                    request_start_ms: number | null
                    result_count: number | null
                    results_painted_ms: number | null
                    server_cold_start: boolean | null
                    server_embedding_ms: number | null
                    server_function_region: string | null
                    server_hydration_ms: number | null
                    server_named_entity_ms: number | null
                    server_preparation_ms: number | null
                    server_retrieval_ms: number | null
                    server_session_reused: boolean | null
                    server_total_ms: number | null
                    surface: string | null
                    trigger: string
                    user_id: string
                }
                Insert: {
                    active_filter_kinds?: string[]
                    changed_filter_kinds?: string[]
                    client_continent?: string | null
                    client_country?: string | null
                    complete_ms?: number | null
                    first_results_ms?: number | null
                    hydrated_painted_ms?: number | null
                    id: string
                    is_filtered: boolean
                    mode: string
                    occurred_at: string
                    outcome: string
                    page_number?: number | null
                    page_offset: number
                    page_was_hidden: boolean
                    path: string
                    platform: string
                    recorded_at?: string
                    request_start_ms?: number | null
                    result_count?: number | null
                    results_painted_ms?: number | null
                    server_cold_start?: boolean | null
                    server_embedding_ms?: number | null
                    server_function_region?: string | null
                    server_hydration_ms?: number | null
                    server_named_entity_ms?: number | null
                    server_preparation_ms?: number | null
                    server_retrieval_ms?: number | null
                    server_session_reused?: boolean | null
                    server_total_ms?: number | null
                    surface?: string | null
                    trigger: string
                    user_id: string
                }
                Update: {
                    active_filter_kinds?: string[]
                    changed_filter_kinds?: string[]
                    client_continent?: string | null
                    client_country?: string | null
                    complete_ms?: number | null
                    first_results_ms?: number | null
                    hydrated_painted_ms?: number | null
                    id?: string
                    is_filtered?: boolean
                    mode?: string
                    occurred_at?: string
                    outcome?: string
                    page_number?: number | null
                    page_offset?: number
                    page_was_hidden?: boolean
                    path?: string
                    platform?: string
                    recorded_at?: string
                    request_start_ms?: number | null
                    result_count?: number | null
                    results_painted_ms?: number | null
                    server_cold_start?: boolean | null
                    server_embedding_ms?: number | null
                    server_function_region?: string | null
                    server_hydration_ms?: number | null
                    server_named_entity_ms?: number | null
                    server_preparation_ms?: number | null
                    server_retrieval_ms?: number | null
                    server_session_reused?: boolean | null
                    server_total_ms?: number | null
                    surface?: string | null
                    trigger?: string
                    user_id?: string
                }
                Relationships: []
            }
            search_performance_global_snapshots: {
                Row: {
                    computed_at: string
                    payload: Json
                    window_days: number
                }
                Insert: {
                    computed_at: string
                    payload: Json
                    window_days: number
                }
                Update: {
                    computed_at?: string
                    payload?: Json
                    window_days?: number
                }
                Relationships: []
            }
            search_query_embeddings: {
                Row: {
                    created_at: string
                    embedding: number[]
                    expires_at: string
                    last_used_at: string
                    model: string
                    query_hash: string
                    user_id: string
                }
                Insert: {
                    created_at?: string
                    embedding: number[]
                    expires_at: string
                    last_used_at?: string
                    model: string
                    query_hash: string
                    user_id: string
                }
                Update: {
                    created_at?: string
                    embedding?: number[]
                    expires_at?: string
                    last_used_at?: string
                    model?: string
                    query_hash?: string
                    user_id?: string
                }
                Relationships: []
            }
            search_result_pages: {
                Row: {
                    base_result_ids: string[]
                    created_at: string
                    displayed_result_ids: string[]
                    id: string
                    page_limit: number
                    page_offset: number
                    rerank_applied: boolean
                    search_session_id: string | null
                    user_id: string
                    user_query_event_id: string | null
                }
                Insert: {
                    base_result_ids?: string[]
                    created_at?: string
                    displayed_result_ids?: string[]
                    id?: string
                    page_limit: number
                    page_offset: number
                    rerank_applied?: boolean
                    search_session_id?: string | null
                    user_id: string
                    user_query_event_id?: string | null
                }
                Update: {
                    base_result_ids?: string[]
                    created_at?: string
                    displayed_result_ids?: string[]
                    id?: string
                    page_limit?: number
                    page_offset?: number
                    rerank_applied?: boolean
                    search_session_id?: string | null
                    user_id?: string
                    user_query_event_id?: string | null
                }
                Relationships: [
                    {
                        foreignKeyName: 'search_result_pages_search_session_id_fkey'
                        columns: ['search_session_id']
                        isOneToOne: false
                        referencedRelation: 'search_sessions'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'search_result_pages_user_query_event_id_fkey'
                        columns: ['user_query_event_id']
                        isOneToOne: false
                        referencedRelation: 'user_query_events'
                        referencedColumns: ['id']
                    },
                ]
            }
            search_rewrite_cache: {
                Row: {
                    cache_key: string
                    created_at: string
                    expires_at: string
                    last_used_at: string
                    normalized_query: string
                    pipeline_fingerprint: string
                    planner_context: Json
                    rewrite_result: Json
                    search_mode: string
                    updated_at: string
                    user_id: string
                }
                Insert: {
                    cache_key: string
                    created_at?: string
                    expires_at: string
                    last_used_at?: string
                    normalized_query: string
                    pipeline_fingerprint: string
                    planner_context: Json
                    rewrite_result: Json
                    search_mode: string
                    updated_at?: string
                    user_id: string
                }
                Update: {
                    cache_key?: string
                    created_at?: string
                    expires_at?: string
                    last_used_at?: string
                    normalized_query?: string
                    pipeline_fingerprint?: string
                    planner_context?: Json
                    rewrite_result?: Json
                    search_mode?: string
                    updated_at?: string
                    user_id?: string
                }
                Relationships: []
            }
            search_sessions: {
                Row: {
                    created_at: string
                    expires_at: string
                    id: string
                    last_used_at: string
                    payload: Json
                    request_hash: string
                    user_id: string
                    user_query_event_id: string | null
                }
                Insert: {
                    created_at?: string
                    expires_at: string
                    id?: string
                    last_used_at?: string
                    payload: Json
                    request_hash: string
                    user_id: string
                    user_query_event_id?: string | null
                }
                Update: {
                    created_at?: string
                    expires_at?: string
                    id?: string
                    last_used_at?: string
                    payload?: Json
                    request_hash?: string
                    user_id?: string
                    user_query_event_id?: string | null
                }
                Relationships: [
                    {
                        foreignKeyName: 'search_sessions_user_query_event_id_fkey'
                        columns: ['user_query_event_id']
                        isOneToOne: false
                        referencedRelation: 'user_query_events'
                        referencedColumns: ['id']
                    },
                ]
            }
            self_hosted_cloud_connections: {
                Row: {
                    connected_at_ms: number
                    instance_id: string
                    token_digest: string
                    user_id: string
                }
                Insert: {
                    connected_at_ms: number
                    instance_id: string
                    token_digest: string
                    user_id: string
                }
                Update: {
                    connected_at_ms?: number
                    instance_id?: string
                    token_digest?: string
                    user_id?: string
                }
                Relationships: []
            }
            self_hosted_content_credentials: {
                Row: {
                    created_at_ms: number
                    instance_id: string
                    instance_url: string
                    token_digest: string
                    updated_at_ms: number
                    user_id: string
                }
                Insert: {
                    created_at_ms: number
                    instance_id: string
                    instance_url: string
                    token_digest: string
                    updated_at_ms: number
                    user_id: string
                }
                Update: {
                    created_at_ms?: number
                    instance_id?: string
                    instance_url?: string
                    token_digest?: string
                    updated_at_ms?: number
                    user_id?: string
                }
                Relationships: []
            }
            self_hosted_content_fetches: {
                Row: {
                    created_at_ms: number
                    expires_at_ms: number
                    fingerprint: string
                    instance_id: string
                    request_id: string
                    reserved_payg_micros: number
                    reserved_subscription_micros: number
                    response_payload: Json | null
                    state: string
                    updated_at_ms: number
                    usage_micros: number
                    user_id: string
                }
                Insert: {
                    created_at_ms: number
                    expires_at_ms: number
                    fingerprint: string
                    instance_id: string
                    request_id: string
                    reserved_payg_micros?: number
                    reserved_subscription_micros?: number
                    response_payload?: Json | null
                    state: string
                    updated_at_ms: number
                    usage_micros: number
                    user_id: string
                }
                Update: {
                    created_at_ms?: number
                    expires_at_ms?: number
                    fingerprint?: string
                    instance_id?: string
                    request_id?: string
                    reserved_payg_micros?: number
                    reserved_subscription_micros?: number
                    response_payload?: Json | null
                    state?: string
                    updated_at_ms?: number
                    usage_micros?: number
                    user_id?: string
                }
                Relationships: []
            }
            shared_resource_grants: {
                Row: {
                    created_at: string
                    grantee_user_id: string
                    id: string
                    revoked_at: string | null
                    role: Database['public']['Enums']['shared_resource_grant_role']
                    shared_resource_id: string
                    updated_at: string
                }
                Insert: {
                    created_at?: string
                    grantee_user_id: string
                    id?: string
                    revoked_at?: string | null
                    role?: Database['public']['Enums']['shared_resource_grant_role']
                    shared_resource_id: string
                    updated_at?: string
                }
                Update: {
                    created_at?: string
                    grantee_user_id?: string
                    id?: string
                    revoked_at?: string | null
                    role?: Database['public']['Enums']['shared_resource_grant_role']
                    shared_resource_id?: string
                    updated_at?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'shared_resource_grants_shared_resource_id_fkey'
                        columns: ['shared_resource_id']
                        isOneToOne: false
                        referencedRelation: 'shared_resources'
                        referencedColumns: ['id']
                    },
                ]
            }
            shared_resource_invites: {
                Row: {
                    accepted_at: string | null
                    accepted_by_user_id: string | null
                    created_at: string
                    id: string
                    invited_by_user_id: string
                    invited_email: string | null
                    invited_email_normalized: string | null
                    revoked_at: string | null
                    role: Database['public']['Enums']['shared_resource_grant_role']
                    shared_resource_id: string
                    updated_at: string
                }
                Insert: {
                    accepted_at?: string | null
                    accepted_by_user_id?: string | null
                    created_at?: string
                    id?: string
                    invited_by_user_id: string
                    invited_email?: string | null
                    invited_email_normalized?: string | null
                    revoked_at?: string | null
                    role?: Database['public']['Enums']['shared_resource_grant_role']
                    shared_resource_id: string
                    updated_at?: string
                }
                Update: {
                    accepted_at?: string | null
                    accepted_by_user_id?: string | null
                    created_at?: string
                    id?: string
                    invited_by_user_id?: string
                    invited_email?: string | null
                    invited_email_normalized?: string | null
                    revoked_at?: string | null
                    role?: Database['public']['Enums']['shared_resource_grant_role']
                    shared_resource_id?: string
                    updated_at?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'shared_resource_invites_shared_resource_id_fkey'
                        columns: ['shared_resource_id']
                        isOneToOne: false
                        referencedRelation: 'shared_resources'
                        referencedColumns: ['id']
                    },
                ]
            }
            shared_resource_visits: {
                Row: {
                    alias: string | null
                    created_at: string
                    first_viewed_at: string
                    id: string
                    last_viewed_at: string
                    shared_resource_id: string
                    updated_at: string
                    user_id: string
                    view_count: number
                }
                Insert: {
                    alias?: string | null
                    created_at?: string
                    first_viewed_at?: string
                    id?: string
                    last_viewed_at?: string
                    shared_resource_id: string
                    updated_at?: string
                    user_id: string
                    view_count?: number
                }
                Update: {
                    alias?: string | null
                    created_at?: string
                    first_viewed_at?: string
                    id?: string
                    last_viewed_at?: string
                    shared_resource_id?: string
                    updated_at?: string
                    user_id?: string
                    view_count?: number
                }
                Relationships: [
                    {
                        foreignKeyName: 'shared_resource_visits_shared_resource_id_fkey'
                        columns: ['shared_resource_id']
                        isOneToOne: false
                        referencedRelation: 'shared_resources'
                        referencedColumns: ['id']
                    },
                ]
            }
            shared_resources: {
                Row: {
                    access_mode: Database['public']['Enums']['shared_resource_access_mode']
                    created_at: string
                    description: string | null
                    external_id: string | null
                    id: string
                    metadata: Json
                    owner_user_id: string
                    public_token: string | null
                    public_token_hash: string | null
                    resource_id: string | null
                    resource_type: Database['public']['Enums']['shared_resource_type']
                    title: string | null
                    updated_at: string
                    view_id: string | null
                }
                Insert: {
                    access_mode: Database['public']['Enums']['shared_resource_access_mode']
                    created_at?: string
                    description?: string | null
                    external_id?: string | null
                    id?: string
                    metadata?: Json
                    owner_user_id: string
                    public_token?: string | null
                    public_token_hash?: string | null
                    resource_id?: string | null
                    resource_type: Database['public']['Enums']['shared_resource_type']
                    title?: string | null
                    updated_at?: string
                    view_id?: string | null
                }
                Update: {
                    access_mode?: Database['public']['Enums']['shared_resource_access_mode']
                    created_at?: string
                    description?: string | null
                    external_id?: string | null
                    id?: string
                    metadata?: Json
                    owner_user_id?: string
                    public_token?: string | null
                    public_token_hash?: string | null
                    resource_id?: string | null
                    resource_type?: Database['public']['Enums']['shared_resource_type']
                    title?: string | null
                    updated_at?: string
                    view_id?: string | null
                }
                Relationships: [
                    {
                        foreignKeyName: 'shared_resources_resource_id_fkey'
                        columns: ['resource_id']
                        isOneToOne: false
                        referencedRelation: 'content_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'shared_resources_resource_id_fkey'
                        columns: ['resource_id']
                        isOneToOne: false
                        referencedRelation: 'ui_e2e_image_enrichment_readiness'
                        referencedColumns: ['content_entity_id']
                    },
                    {
                        foreignKeyName: 'shared_resources_view_id_fkey'
                        columns: ['view_id']
                        isOneToOne: false
                        referencedRelation: 'views'
                        referencedColumns: ['id']
                    },
                ]
            }
            stripe_customers: {
                Row: {
                    created_at: string
                    stripe_customer_id: string
                    user_id: string
                }
                Insert: {
                    created_at?: string
                    stripe_customer_id: string
                    user_id: string
                }
                Update: {
                    created_at?: string
                    stripe_customer_id?: string
                    user_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'stripe_customers_user_id_fkey'
                        columns: ['user_id']
                        isOneToOne: true
                        referencedRelation: 'user_profiles'
                        referencedColumns: ['id']
                    },
                ]
            }
            twitter_bot_mentions: {
                Row: {
                    created_at: string
                    failure_reason: string | null
                    id: string
                    in_reply_to_tweet_id: string | null
                    intent: string | null
                    mention_text: string
                    reply_thread_tweet_ids: Json
                    reply_user_library_id: string | null
                    status: string
                    target_user_library_id: string | null
                    tweet_id: string
                    twitter_handle: string | null
                    twitter_user_id: string | null
                    updated_at: string
                    user_id: string | null
                }
                Insert: {
                    created_at?: string
                    failure_reason?: string | null
                    id?: string
                    in_reply_to_tweet_id?: string | null
                    intent?: string | null
                    mention_text: string
                    reply_thread_tweet_ids?: Json
                    reply_user_library_id?: string | null
                    status?: string
                    target_user_library_id?: string | null
                    tweet_id: string
                    twitter_handle?: string | null
                    twitter_user_id?: string | null
                    updated_at?: string
                    user_id?: string | null
                }
                Update: {
                    created_at?: string
                    failure_reason?: string | null
                    id?: string
                    in_reply_to_tweet_id?: string | null
                    intent?: string | null
                    mention_text?: string
                    reply_thread_tweet_ids?: Json
                    reply_user_library_id?: string | null
                    status?: string
                    target_user_library_id?: string | null
                    tweet_id?: string
                    twitter_handle?: string | null
                    twitter_user_id?: string | null
                    updated_at?: string
                    user_id?: string | null
                }
                Relationships: [
                    {
                        foreignKeyName: 'twitter_bot_mentions_reply_user_library_id_fkey'
                        columns: ['reply_user_library_id']
                        isOneToOne: false
                        referencedRelation: 'user_content_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'twitter_bot_mentions_target_user_library_id_fkey'
                        columns: ['target_user_library_id']
                        isOneToOne: false
                        referencedRelation: 'user_content_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'twitter_bot_mentions_user_id_fkey'
                        columns: ['user_id']
                        isOneToOne: false
                        referencedRelation: 'user_profiles'
                        referencedColumns: ['id']
                    },
                ]
            }
            user_auto_tagging_rules: {
                Row: {
                    add_tag_ids: string[]
                    ai_prompt: string | null
                    condition_expression: Json | null
                    content_types: string[]
                    created_at: string
                    enabled: boolean
                    id: string
                    missing_tag: boolean | null
                    tag_id: string | null
                    text_queries: string[]
                    updated_at: string
                    user_id: string
                }
                Insert: {
                    add_tag_ids?: string[]
                    ai_prompt?: string | null
                    condition_expression?: Json | null
                    content_types?: string[]
                    created_at?: string
                    enabled?: boolean
                    id?: string
                    missing_tag?: never
                    tag_id?: string | null
                    text_queries?: string[]
                    updated_at?: string
                    user_id: string
                }
                Update: {
                    add_tag_ids?: string[]
                    ai_prompt?: string | null
                    condition_expression?: Json | null
                    content_types?: string[]
                    created_at?: string
                    enabled?: boolean
                    id?: string
                    missing_tag?: never
                    tag_id?: string | null
                    text_queries?: string[]
                    updated_at?: string
                    user_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'user_auto_tagging_rules_tag_id_fkey'
                        columns: ['tag_id']
                        isOneToOne: false
                        referencedRelation: 'user_tags'
                        referencedColumns: ['id']
                    },
                ]
            }
            user_content_entities: {
                Row: {
                    backlink_count: number
                    content_id: string
                    content_type:
                        | Database['public']['Enums']['content_entity_type']
                        | null
                    created_at: string
                    highlight_color: number | null
                    id: string
                    user_id: string
                }
                Insert: {
                    backlink_count?: number
                    content_id: string
                    content_type?:
                        | Database['public']['Enums']['content_entity_type']
                        | null
                    created_at?: string
                    highlight_color?: number | null
                    id?: string
                    user_id: string
                }
                Update: {
                    backlink_count?: number
                    content_id?: string
                    content_type?:
                        | Database['public']['Enums']['content_entity_type']
                        | null
                    created_at?: string
                    highlight_color?: number | null
                    id?: string
                    user_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'user_content_entities_content_id_fkey'
                        columns: ['content_id']
                        isOneToOne: false
                        referencedRelation: 'content_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'user_content_entities_content_id_fkey'
                        columns: ['content_id']
                        isOneToOne: false
                        referencedRelation: 'ui_e2e_image_enrichment_readiness'
                        referencedColumns: ['content_entity_id']
                    },
                ]
            }
            user_content_entity_references: {
                Row: {
                    created_at: string
                    id: string
                    social_reference_id: string | null
                    source_library_id: string
                    target_library_id: string
                    user_id: string
                }
                Insert: {
                    created_at?: string
                    id?: string
                    social_reference_id?: string | null
                    source_library_id: string
                    target_library_id: string
                    user_id: string
                }
                Update: {
                    created_at?: string
                    id?: string
                    social_reference_id?: string | null
                    source_library_id?: string
                    target_library_id?: string
                    user_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'user_content_entity_references_social_reference_id_fkey'
                        columns: ['social_reference_id']
                        isOneToOne: false
                        referencedRelation: 'content_entities_relationships'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'user_content_entity_references_source_owned_fk'
                        columns: ['source_library_id', 'user_id']
                        isOneToOne: false
                        referencedRelation: 'user_content_entities'
                        referencedColumns: ['id', 'user_id']
                    },
                    {
                        foreignKeyName: 'user_content_entity_references_target_owned_fk'
                        columns: ['target_library_id', 'user_id']
                        isOneToOne: false
                        referencedRelation: 'user_content_entities'
                        referencedColumns: ['id', 'user_id']
                    },
                ]
            }
            user_content_entity_tags: {
                Row: {
                    classification_revision: number | null
                    confidence: number | null
                    content_entity_id: string
                    created_at: string
                    id: string
                    reason: string | null
                    tag_id: string
                    user_id: string
                    user_library_id: string | null
                }
                Insert: {
                    classification_revision?: number | null
                    confidence?: number | null
                    content_entity_id: string
                    created_at?: string
                    id?: string
                    reason?: string | null
                    tag_id: string
                    user_id: string
                    user_library_id?: string | null
                }
                Update: {
                    classification_revision?: number | null
                    confidence?: number | null
                    content_entity_id?: string
                    created_at?: string
                    id?: string
                    reason?: string | null
                    tag_id?: string
                    user_id?: string
                    user_library_id?: string | null
                }
                Relationships: [
                    {
                        foreignKeyName: 'user_content_entity_tags_content_entity_id_fkey'
                        columns: ['content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'content_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'user_content_entity_tags_content_entity_id_fkey'
                        columns: ['content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'ui_e2e_image_enrichment_readiness'
                        referencedColumns: ['content_entity_id']
                    },
                    {
                        foreignKeyName: 'user_content_entity_tags_tag_id_fkey'
                        columns: ['tag_id']
                        isOneToOne: false
                        referencedRelation: 'user_tags'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'user_content_entity_tags_user_library_id_fkey'
                        columns: ['user_library_id']
                        isOneToOne: false
                        referencedRelation: 'user_content_entities'
                        referencedColumns: ['id']
                    },
                ]
            }
            user_data_migration_runs: {
                Row: {
                    completed_at: string | null
                    consecutive_failures: number
                    created_at: string
                    destination_user_id: string
                    dismissed_at: string | null
                    failed_at: string | null
                    failure_code: string | null
                    failure_metadata: Json
                    final_delta_cutoff_at: string | null
                    id: string
                    initial_cutoff_at: string
                    lease_expires_at: string | null
                    lease_owner: string | null
                    legacy_firebase_uid: string
                    next_attempt_at: string
                    queued_at: string
                    stage: string
                    started_at: string | null
                    status: string
                    support_reference: string
                    updated_at: string
                }
                Insert: {
                    completed_at?: string | null
                    consecutive_failures?: number
                    created_at?: string
                    destination_user_id: string
                    dismissed_at?: string | null
                    failed_at?: string | null
                    failure_code?: string | null
                    failure_metadata?: Json
                    final_delta_cutoff_at?: string | null
                    id?: string
                    initial_cutoff_at?: string
                    lease_expires_at?: string | null
                    lease_owner?: string | null
                    legacy_firebase_uid: string
                    next_attempt_at?: string
                    queued_at?: string
                    stage?: string
                    started_at?: string | null
                    status?: string
                    support_reference?: string
                    updated_at?: string
                }
                Update: {
                    completed_at?: string | null
                    consecutive_failures?: number
                    created_at?: string
                    destination_user_id?: string
                    dismissed_at?: string | null
                    failed_at?: string | null
                    failure_code?: string | null
                    failure_metadata?: Json
                    final_delta_cutoff_at?: string | null
                    id?: string
                    initial_cutoff_at?: string
                    lease_expires_at?: string | null
                    lease_owner?: string | null
                    legacy_firebase_uid?: string
                    next_attempt_at?: string
                    queued_at?: string
                    stage?: string
                    started_at?: string | null
                    status?: string
                    support_reference?: string
                    updated_at?: string
                }
                Relationships: []
            }
            user_data_migration_state: {
                Row: {
                    created_at: string
                    delta_completed_at: string | null
                    delta_started_at: string | null
                    delta_status: string
                    full_completed_at: string | null
                    full_cutoff_at: string
                    full_started_at: string | null
                    full_status: string
                    last_error: string | null
                    legacy_firebase_uid: string
                    updated_at: string
                    user_id: string
                }
                Insert: {
                    created_at?: string
                    delta_completed_at?: string | null
                    delta_started_at?: string | null
                    delta_status?: string
                    full_completed_at?: string | null
                    full_cutoff_at: string
                    full_started_at?: string | null
                    full_status?: string
                    last_error?: string | null
                    legacy_firebase_uid: string
                    updated_at?: string
                    user_id: string
                }
                Update: {
                    created_at?: string
                    delta_completed_at?: string | null
                    delta_started_at?: string | null
                    delta_status?: string
                    full_completed_at?: string | null
                    full_cutoff_at?: string
                    full_started_at?: string | null
                    full_status?: string
                    last_error?: string | null
                    legacy_firebase_uid?: string
                    updated_at?: string
                    user_id?: string
                }
                Relationships: []
            }
            user_data_migration_worker_configuration: {
                Row: {
                    created_at: string
                    id: boolean
                    updated_at: string
                    worker_url: string
                }
                Insert: {
                    created_at?: string
                    id?: boolean
                    updated_at?: string
                    worker_url: string
                }
                Update: {
                    created_at?: string
                    id?: boolean
                    updated_at?: string
                    worker_url?: string
                }
                Relationships: []
            }
            user_data_migration_worker_credentials: {
                Row: {
                    created_at: string
                    credential_hash: string
                    id: boolean
                    rotated_at: string
                }
                Insert: {
                    created_at?: string
                    credential_hash: string
                    id?: boolean
                    rotated_at?: string
                }
                Update: {
                    created_at?: string
                    credential_hash?: string
                    id?: boolean
                    rotated_at?: string
                }
                Relationships: []
            }
            user_failed_url_inbox: {
                Row: {
                    content_type: string
                    created_at: string
                    failure_code: string | null
                    failure_message: string
                    id: string
                    normalized_url: string
                    source: string
                    updated_at: string
                    url: string
                    user_id: string | null
                }
                Insert: {
                    content_type: string
                    created_at?: string
                    failure_code?: string | null
                    failure_message: string
                    id?: string
                    normalized_url: string
                    source: string
                    updated_at?: string
                    url: string
                    user_id?: string | null
                }
                Update: {
                    content_type?: string
                    created_at?: string
                    failure_code?: string | null
                    failure_message?: string
                    id?: string
                    normalized_url?: string
                    source?: string
                    updated_at?: string
                    url?: string
                    user_id?: string | null
                }
                Relationships: []
            }
            user_folders: {
                Row: {
                    created_at: string
                    id: string
                    members: Json
                    name: string
                    parent_id: string | null
                    updated_at: string
                    user_id: string
                }
                Insert: {
                    created_at?: string
                    id?: string
                    members?: Json
                    name: string
                    parent_id?: string | null
                    updated_at?: string
                    user_id: string
                }
                Update: {
                    created_at?: string
                    id?: string
                    members?: Json
                    name?: string
                    parent_id?: string | null
                    updated_at?: string
                    user_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'user_folders_parent_id_fkey'
                        columns: ['parent_id']
                        isOneToOne: false
                        referencedRelation: 'user_folders'
                        referencedColumns: ['id']
                    },
                ]
            }
            user_library_versions: {
                Row: {
                    library_version: number
                    updated_at: string
                    user_id: string
                }
                Insert: {
                    library_version?: number
                    updated_at?: string
                    user_id: string
                }
                Update: {
                    library_version?: number
                    updated_at?: string
                    user_id?: string
                }
                Relationships: []
            }
            user_named_entities: {
                Row: {
                    first_seen_at: string
                    last_seen_at: string
                    named_entity_id: string
                    saved_content_count: number
                    updated_at: string
                    user_id: string
                }
                Insert: {
                    first_seen_at?: string
                    last_seen_at?: string
                    named_entity_id: string
                    saved_content_count?: number
                    updated_at?: string
                    user_id: string
                }
                Update: {
                    first_seen_at?: string
                    last_seen_at?: string
                    named_entity_id?: string
                    saved_content_count?: number
                    updated_at?: string
                    user_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'user_named_entities_named_entity_id_fkey'
                        columns: ['named_entity_id']
                        isOneToOne: false
                        referencedRelation: 'named_entities'
                        referencedColumns: ['id']
                    },
                ]
            }
            user_profiles: {
                Row: {
                    beta_channel: boolean
                    created_at: string
                    email: string
                    entitlements: Json
                    featurebase_jwt_token: string | null
                    featurebase_signed_up: boolean
                    id: string
                    is_admin: boolean
                    is_twitter_bot_placeholder: boolean
                    likely_time_zone: string | null
                    likely_time_zone_source: string | null
                    onboarding_path: Json
                    picture: string | null
                    settings: Json
                    signup_ip_address: string | null
                    signup_ip_address_source: string | null
                    twitter_user_id: string | null
                    updated_at: string
                }
                Insert: {
                    beta_channel?: boolean
                    created_at?: string
                    email: string
                    entitlements?: Json
                    featurebase_jwt_token?: string | null
                    featurebase_signed_up?: boolean
                    id: string
                    is_admin?: boolean
                    is_twitter_bot_placeholder?: boolean
                    likely_time_zone?: string | null
                    likely_time_zone_source?: string | null
                    onboarding_path?: Json
                    picture?: string | null
                    settings?: Json
                    signup_ip_address?: string | null
                    signup_ip_address_source?: string | null
                    twitter_user_id?: string | null
                    updated_at?: string
                }
                Update: {
                    beta_channel?: boolean
                    created_at?: string
                    email?: string
                    entitlements?: Json
                    featurebase_jwt_token?: string | null
                    featurebase_signed_up?: boolean
                    id?: string
                    is_admin?: boolean
                    is_twitter_bot_placeholder?: boolean
                    likely_time_zone?: string | null
                    likely_time_zone_source?: string | null
                    onboarding_path?: Json
                    picture?: string | null
                    settings?: Json
                    signup_ip_address?: string | null
                    signup_ip_address_source?: string | null
                    twitter_user_id?: string | null
                    updated_at?: string
                }
                Relationships: []
            }
            user_prompt_templates: {
                Row: {
                    created_at: string
                    data: Json
                    deleted_at: string | null
                    id: string
                    updated_at: string
                    user_id: string
                }
                Insert: {
                    created_at?: string
                    data: Json
                    deleted_at?: string | null
                    id: string
                    updated_at?: string
                    user_id: string
                }
                Update: {
                    created_at?: string
                    data?: Json
                    deleted_at?: string | null
                    id?: string
                    updated_at?: string
                    user_id?: string
                }
                Relationships: []
            }
            user_public_profiles: {
                Row: {
                    bio: string | null
                    created_at: string
                    display_name: string | null
                    memex_handle: string | null
                    metadata: Json
                    updated_at: string
                    user_id: string
                }
                Insert: {
                    bio?: string | null
                    created_at?: string
                    display_name?: string | null
                    memex_handle?: string | null
                    metadata?: Json
                    updated_at?: string
                    user_id: string
                }
                Update: {
                    bio?: string | null
                    created_at?: string
                    display_name?: string | null
                    memex_handle?: string | null
                    metadata?: Json
                    updated_at?: string
                    user_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'user_public_profiles_user_id_fkey'
                        columns: ['user_id']
                        isOneToOne: true
                        referencedRelation: 'user_profiles'
                        referencedColumns: ['id']
                    },
                ]
            }
            user_query_events: {
                Row: {
                    applied_filters: Json | null
                    chat_thread_content_entity_id: string | null
                    created_at: string
                    id: string
                    query: string
                    search_request_id: string | null
                    search_result_content_entities: Json | null
                    search_result_count: number | null
                    type: Database['public']['Enums']['user_query_event_type']
                    user_id: string
                }
                Insert: {
                    applied_filters?: Json | null
                    chat_thread_content_entity_id?: string | null
                    created_at?: string
                    id?: string
                    query: string
                    search_request_id?: string | null
                    search_result_content_entities?: Json | null
                    search_result_count?: number | null
                    type: Database['public']['Enums']['user_query_event_type']
                    user_id: string
                }
                Update: {
                    applied_filters?: Json | null
                    chat_thread_content_entity_id?: string | null
                    created_at?: string
                    id?: string
                    query?: string
                    search_request_id?: string | null
                    search_result_content_entities?: Json | null
                    search_result_count?: number | null
                    type?: Database['public']['Enums']['user_query_event_type']
                    user_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'user_query_events_chat_thread_content_entity_id_fkey'
                        columns: ['chat_thread_content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'content_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'user_query_events_chat_thread_content_entity_id_fkey'
                        columns: ['chat_thread_content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'ui_e2e_image_enrichment_readiness'
                        referencedColumns: ['content_entity_id']
                    },
                ]
            }
            user_tags: {
                Row: {
                    avatar_path: string | null
                    created_at: string
                    description: string | null
                    external_id: string | null
                    hidden: boolean
                    id: string
                    kind: string | null
                    name: string
                    normalized_name: string | null
                    special_type: string | null
                    tag_type: string | null
                    type: string
                    updated_at: string
                    user_id: string
                }
                Insert: {
                    avatar_path?: string | null
                    created_at?: string
                    description?: string | null
                    external_id?: string | null
                    hidden?: boolean
                    id?: string
                    kind?: string | null
                    name: string
                    normalized_name?: string | null
                    special_type?: string | null
                    tag_type?: string | null
                    type?: string
                    updated_at?: string
                    user_id: string
                }
                Update: {
                    avatar_path?: string | null
                    created_at?: string
                    description?: string | null
                    external_id?: string | null
                    hidden?: boolean
                    id?: string
                    kind?: string | null
                    name?: string
                    normalized_name?: string | null
                    special_type?: string | null
                    tag_type?: string | null
                    type?: string
                    updated_at?: string
                    user_id?: string
                }
                Relationships: []
            }
            view_ai_filter_artifacts: {
                Row: {
                    ai_filter_id: string
                    auto_tagging_rule_id: string
                    created_at: string
                    tag_id: string
                    updated_at: string
                    user_id: string
                    view_id: string
                }
                Insert: {
                    ai_filter_id: string
                    auto_tagging_rule_id: string
                    created_at?: string
                    tag_id: string
                    updated_at?: string
                    user_id: string
                    view_id: string
                }
                Update: {
                    ai_filter_id?: string
                    auto_tagging_rule_id?: string
                    created_at?: string
                    tag_id?: string
                    updated_at?: string
                    user_id?: string
                    view_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'view_ai_filter_artifacts_auto_tagging_rule_id_fkey'
                        columns: ['auto_tagging_rule_id']
                        isOneToOne: true
                        referencedRelation: 'user_auto_tagging_rules'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'view_ai_filter_artifacts_tag_id_fkey'
                        columns: ['tag_id']
                        isOneToOne: true
                        referencedRelation: 'user_tags'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'view_ai_filter_artifacts_view_id_fkey'
                        columns: ['view_id']
                        isOneToOne: false
                        referencedRelation: 'views'
                        referencedColumns: ['id']
                    },
                ]
            }
            view_ai_filter_classifications: {
                Row: {
                    ai_filter_id: string
                    auto_tagging_rule_id: string
                    classification_revision: number
                    classified_at: string
                    content_entity_id: string
                    explanation: string
                    id: string
                    relevance_score: number | null
                    user_id: string
                    view_id: string
                }
                Insert: {
                    ai_filter_id: string
                    auto_tagging_rule_id: string
                    classification_revision: number
                    classified_at?: string
                    content_entity_id: string
                    explanation: string
                    id?: string
                    relevance_score?: number | null
                    user_id: string
                    view_id: string
                }
                Update: {
                    ai_filter_id?: string
                    auto_tagging_rule_id?: string
                    classification_revision?: number
                    classified_at?: string
                    content_entity_id?: string
                    explanation?: string
                    id?: string
                    relevance_score?: number | null
                    user_id?: string
                    view_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'view_ai_filter_classifications_auto_tagging_rule_id_fkey'
                        columns: ['auto_tagging_rule_id']
                        isOneToOne: false
                        referencedRelation: 'user_auto_tagging_rules'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'view_ai_filter_classifications_content_entity_id_fkey'
                        columns: ['content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'content_entities'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'view_ai_filter_classifications_content_entity_id_fkey'
                        columns: ['content_entity_id']
                        isOneToOne: false
                        referencedRelation: 'ui_e2e_image_enrichment_readiness'
                        referencedColumns: ['content_entity_id']
                    },
                    {
                        foreignKeyName: 'view_ai_filter_classifications_view_id_fkey'
                        columns: ['view_id']
                        isOneToOne: false
                        referencedRelation: 'views'
                        referencedColumns: ['id']
                    },
                ]
            }
            view_read_states: {
                Row: {
                    created_at: string
                    seen_activity_revision: number
                    updated_at: string
                    user_id: string
                    view_id: string
                }
                Insert: {
                    created_at?: string
                    seen_activity_revision?: number
                    updated_at?: string
                    user_id: string
                    view_id: string
                }
                Update: {
                    created_at?: string
                    seen_activity_revision?: number
                    updated_at?: string
                    user_id?: string
                    view_id?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'view_read_states_view_id_fkey'
                        columns: ['view_id']
                        isOneToOne: false
                        referencedRelation: 'views'
                        referencedColumns: ['id']
                    },
                ]
            }
            views: {
                Row: {
                    activity_baseline_event_id: number
                    activity_baseline_revision: number
                    activity_revision: number
                    ai_filters: Json
                    created_at: string
                    description: string
                    editor_scope: Json
                    favicon: string
                    id: string
                    revision: number
                    scope: Json
                    title: string
                    updated_at: string
                    user_id: string
                }
                Insert: {
                    activity_baseline_event_id?: number
                    activity_baseline_revision?: number
                    activity_revision?: number
                    ai_filters?: Json
                    created_at?: string
                    description?: string
                    editor_scope: Json
                    favicon?: string
                    id?: string
                    revision?: number
                    scope: Json
                    title: string
                    updated_at?: string
                    user_id: string
                }
                Update: {
                    activity_baseline_event_id?: number
                    activity_baseline_revision?: number
                    activity_revision?: number
                    ai_filters?: Json
                    created_at?: string
                    description?: string
                    editor_scope?: Json
                    favicon?: string
                    id?: string
                    revision?: number
                    scope?: Json
                    title?: string
                    updated_at?: string
                    user_id?: string
                }
                Relationships: []
            }
            watch_pairing_approval_attempts: {
                Row: {
                    attempts: number
                    user_id: string
                    window_started_at: string
                }
                Insert: {
                    attempts?: number
                    user_id: string
                    window_started_at?: string
                }
                Update: {
                    attempts?: number
                    user_id?: string
                    window_started_at?: string
                }
                Relationships: []
            }
            watch_pairing_tickets: {
                Row: {
                    approval_attempts: number
                    approved_at: string | null
                    code_hash: string
                    consumed_at: string | null
                    created_at: string
                    expires_at: string
                    id: string
                    user_id: string | null
                    watch_secret_hash: string
                }
                Insert: {
                    approval_attempts?: number
                    approved_at?: string | null
                    code_hash: string
                    consumed_at?: string | null
                    created_at?: string
                    expires_at: string
                    id?: string
                    user_id?: string | null
                    watch_secret_hash: string
                }
                Update: {
                    approval_attempts?: number
                    approved_at?: string | null
                    code_hash?: string
                    consumed_at?: string | null
                    created_at?: string
                    expires_at?: string
                    id?: string
                    user_id?: string | null
                    watch_secret_hash?: string
                }
                Relationships: []
            }
            x_sync_connections: {
                Row: {
                    auth_mode: string
                    baseline_ids: Json
                    connected_at: string
                    created_at: string
                    enabled: boolean
                    import_lease_expires_at: string | null
                    import_state: Json
                    last_active_at: string
                    last_attempt_at: string | null
                    last_daily_check_on: string | null
                    last_error_message: string | null
                    last_folder_sync_at: string | null
                    last_memex_active_at: string
                    last_success_at: string | null
                    lease_expires_at: string | null
                    like_subscription_id: string | null
                    own_webhook_id: string | null
                    own_webhook_key: string | null
                    paused_at: string | null
                    posts_since_id: string | null
                    refresh_token_ciphertext: string | null
                    refresh_token_iv: string | null
                    resync_requested: boolean
                    status: string
                    updated_at: string
                    user_id: string
                    x_user_id: string
                    x_username: string | null
                }
                Insert: {
                    auth_mode: string
                    baseline_ids?: Json
                    connected_at?: string
                    created_at?: string
                    enabled?: boolean
                    import_lease_expires_at?: string | null
                    import_state?: Json
                    last_active_at?: string
                    last_attempt_at?: string | null
                    last_daily_check_on?: string | null
                    last_error_message?: string | null
                    last_folder_sync_at?: string | null
                    last_memex_active_at?: string
                    last_success_at?: string | null
                    lease_expires_at?: string | null
                    like_subscription_id?: string | null
                    own_webhook_id?: string | null
                    own_webhook_key?: string | null
                    paused_at?: string | null
                    posts_since_id?: string | null
                    refresh_token_ciphertext?: string | null
                    refresh_token_iv?: string | null
                    resync_requested?: boolean
                    status?: string
                    updated_at?: string
                    user_id: string
                    x_user_id: string
                    x_username?: string | null
                }
                Update: {
                    auth_mode?: string
                    baseline_ids?: Json
                    connected_at?: string
                    created_at?: string
                    enabled?: boolean
                    import_lease_expires_at?: string | null
                    import_state?: Json
                    last_active_at?: string
                    last_attempt_at?: string | null
                    last_daily_check_on?: string | null
                    last_error_message?: string | null
                    last_folder_sync_at?: string | null
                    last_memex_active_at?: string
                    last_success_at?: string | null
                    lease_expires_at?: string | null
                    like_subscription_id?: string | null
                    own_webhook_id?: string | null
                    own_webhook_key?: string | null
                    paused_at?: string | null
                    posts_since_id?: string | null
                    refresh_token_ciphertext?: string | null
                    refresh_token_iv?: string | null
                    resync_requested?: boolean
                    status?: string
                    updated_at?: string
                    user_id?: string
                    x_user_id?: string
                    x_username?: string | null
                }
                Relationships: []
            }
        }
        Views: {
            ui_e2e_image_enrichment_readiness: {
                Row: {
                    content_entity_id: string | null
                    described_image_count: number | null
                    image_count: number | null
                    user_id: string | null
                }
                Relationships: []
            }
        }
        Functions: {
            ack_qdrant_named_entity_alias_sync: {
                Args: { p_items: Json }
                Returns: number
            }
            acquire_ai_runtime_connection_auth_lease: {
                Args: {
                    p_connection_id: string
                    p_lease_seconds: number
                    p_lease_token: string
                    p_user_id: string
                }
                Returns: boolean
            }
            acquire_ai_runtime_session_lease: {
                Args: {
                    p_execution_id: string
                    p_expected_generation: number
                    p_lease_seconds?: number
                    p_lease_token: string
                    p_session_id: string
                }
                Returns: {
                    adapter_version: string
                    capability_snapshot: Json
                    connection_id: string
                    conversation_revision: number
                    created_at: string
                    id: string
                    last_committed_sequence: number
                    lease_execution_id: string | null
                    lease_expires_at: string | null
                    lease_token: string | null
                    memex_thread_id: string | null
                    provider_session_id: string | null
                    runtime_version: string
                    state_bundle_checksum: string | null
                    state_bundle_path: string | null
                    state_generation: number
                    state_mode: string
                    status: string
                    task_kind: string
                    updated_at: string
                    user_id: string
                    workspace_id: string
                }
                SetofOptions: {
                    from: '*'
                    to: 'ai_runtime_sessions'
                    isOneToOne: true
                    isSetofReturn: false
                }
            }
            advance_qdrant_search_backfill: {
                Args: { p_limit?: number }
                Returns: Json
            }
            append_ai_runtime_event: {
                Args: {
                    p_event_type: string
                    p_execution_id: string
                    p_payload: Json
                    p_provider: string
                    p_provider_event_id?: string
                    p_schema_version?: number
                    p_user_id: string
                }
                Returns: {
                    created_at: string
                    event_type: string
                    execution_id: string
                    id: string
                    payload: Json
                    provider: string
                    provider_event_id: string | null
                    schema_version: number
                    sequence: number
                    user_id: string
                }
                SetofOptions: {
                    from: '*'
                    to: 'ai_runtime_events'
                    isOneToOne: true
                    isSetofReturn: false
                }
            }
            apply_pdf_ingestion_page_job_outcomes: {
                Args: {
                    p_completed_page_job_ids?: string[]
                    p_failed_updates?: Json
                }
                Returns: {
                    completed_count: number
                    failed_updated_count: number
                }[]
            }
            assert_view_actor: {
                Args: { p_user_id: string }
                Returns: undefined
            }
            assert_view_ai_configuration: {
                Args: { p_ai_filters: Json; p_editor_scope: Json }
                Returns: undefined
            }
            backfill_qdrant_search_sync: {
                Args: { p_after?: string; p_limit?: number }
                Returns: {
                    content_id: string
                }[]
            }
            begin_qdrant_search_sync_write: {
                Args: { p_claim_id: string }
                Returns: boolean
            }
            bind_qdrant_search_sync_target: {
                Args: { p_target: string }
                Returns: undefined
            }
            can_access_view: {
                Args: { p_user_id: string; p_view_id: string }
                Returns: boolean
            }
            can_manage_content_entity_relationship_source: {
                Args: { p_source_id: string }
                Returns: boolean
            }
            chat_thread_message_payload: {
                Args: {
                    p_message: Database['public']['Tables']['chat_thread_messages']['Row']
                }
                Returns: Json
            }
            checkpoint_migration_processing_requests: {
                Args: {
                    p_checkpoints: Json
                    p_run_id: string
                    p_worker_id?: string
                }
                Returns: undefined
            }
            chunk_text: {
                Args: {
                    p_chunk: Database['public']['Tables']['content_search_chunks']['Row']
                }
                Returns: string
            }
            claim_ai_runtime_subscription_refresh: {
                Args: {
                    p_claim_token: string
                    p_connection_id: string
                    p_lease_seconds?: number
                    p_user_id: string
                }
                Returns: {
                    claim_expires_at: string
                    claimed: boolean
                    credential_version: number
                }[]
            }
            claim_auto_tagging_backfill_requests: {
                Args: { p_limit?: number; p_stale_after_minutes?: number }
                Returns: {
                    content_entity_id: string
                    content_type: string
                    request_id: string
                    rule_id: string
                    user_id: string
                }[]
            }
            claim_chat_thread_indexing_jobs: {
                Args: { p_lease_duration?: string; p_limit?: number }
                Returns: {
                    attempts: number
                    claim_id: string
                    claim_revision: number
                    thread_id: string
                }[]
            }
            claim_due_x_sync_connections: {
                Args: { p_batch_size?: number; p_lease_duration?: string }
                Returns: {
                    auth_mode: string
                    baseline_ids: Json
                    connected_at: string
                    created_at: string
                    enabled: boolean
                    import_lease_expires_at: string | null
                    import_state: Json
                    last_active_at: string
                    last_attempt_at: string | null
                    last_daily_check_on: string | null
                    last_error_message: string | null
                    last_folder_sync_at: string | null
                    last_memex_active_at: string
                    last_success_at: string | null
                    lease_expires_at: string | null
                    like_subscription_id: string | null
                    own_webhook_id: string | null
                    own_webhook_key: string | null
                    paused_at: string | null
                    posts_since_id: string | null
                    refresh_token_ciphertext: string | null
                    refresh_token_iv: string | null
                    resync_requested: boolean
                    status: string
                    updated_at: string
                    user_id: string
                    x_user_id: string
                    x_username: string | null
                }[]
                SetofOptions: {
                    from: '*'
                    to: 'x_sync_connections'
                    isOneToOne: false
                    isSetofReturn: true
                }
            }
            claim_handoff_preparation_jobs: {
                Args: { p_lease_seconds?: number; p_limit?: number }
                Returns: {
                    attempt_count: number
                    handoff_id: string
                    user_id: string
                }[]
            }
            claim_named_entity_extraction_jobs: {
                Args: { p_limit?: number; p_stale_after?: string }
                Returns: {
                    attempts: number
                    entity_id: string
                    indexing_generation_id: string
                    job_id: string
                    max_attempts: number
                    user_id: string
                }[]
            }
            claim_named_entity_resolution_job: {
                Args: { p_stale_after?: string }
                Returns: {
                    attempts: number
                    entity_id: string
                    indexing_generation_id: string
                    job_id: string
                    max_attempts: number
                    user_id: string
                }[]
            }
            claim_pdf_embedding_jobs: {
                Args: { p_limit?: number; p_stale_after?: string }
                Returns: {
                    batch_limit: number
                    chunk_index_start: number
                    entity_id: string
                    job_id: string
                }[]
            }
            claim_pdf_ingestion_jobs: {
                Args: { p_limit?: number; p_stale_after?: string }
                Returns: {
                    claimed_from_status: string
                    content_entity_id: string
                    job_id: string
                }[]
            }
            claim_pdf_ingestion_page_jobs: {
                Args: {
                    p_ingestion_job_id?: string
                    p_limit?: number
                    p_stale_after?: string
                }
                Returns: {
                    attempts: number
                    claimed_from_status: string
                    content_entity_id: string
                    include_extracted_images: boolean
                    ingestion_job_id: string
                    max_attempts: number
                    model: string
                    page_job_id: string
                    page_number: number
                    source_storage_path: string
                    transcription_prompt: string
                }[]
            }
            claim_qdrant_search_sync: {
                Args: { p_limit?: number }
                Returns: {
                    claim_id: string
                    content_id: string
                    revision: number
                }[]
            }
            claim_unreferenced_content_body_objects: {
                Args: { p_limit?: number }
                Returns: {
                    path: string
                }[]
            }
            claim_user_data_migration_runs: {
                Args: {
                    p_lease_owner: string
                    p_lease_seconds?: number
                    p_limit?: number
                }
                Returns: {
                    completed_at: string | null
                    consecutive_failures: number
                    created_at: string
                    destination_user_id: string
                    dismissed_at: string | null
                    failed_at: string | null
                    failure_code: string | null
                    failure_metadata: Json
                    final_delta_cutoff_at: string | null
                    id: string
                    initial_cutoff_at: string
                    lease_expires_at: string | null
                    lease_owner: string | null
                    legacy_firebase_uid: string
                    next_attempt_at: string
                    queued_at: string
                    stage: string
                    started_at: string | null
                    status: string
                    support_reference: string
                    updated_at: string
                }[]
                SetofOptions: {
                    from: '*'
                    to: 'user_data_migration_runs'
                    isOneToOne: false
                    isSetofReturn: true
                }
            }
            claim_x_sync_connection: {
                Args: { p_lease_duration?: string; p_user_id: string }
                Returns: {
                    auth_mode: string
                    baseline_ids: Json
                    connected_at: string
                    created_at: string
                    enabled: boolean
                    import_lease_expires_at: string | null
                    import_state: Json
                    last_active_at: string
                    last_attempt_at: string | null
                    last_daily_check_on: string | null
                    last_error_message: string | null
                    last_folder_sync_at: string | null
                    last_memex_active_at: string
                    last_success_at: string | null
                    lease_expires_at: string | null
                    like_subscription_id: string | null
                    own_webhook_id: string | null
                    own_webhook_key: string | null
                    paused_at: string | null
                    posts_since_id: string | null
                    refresh_token_ciphertext: string | null
                    refresh_token_iv: string | null
                    resync_requested: boolean
                    status: string
                    updated_at: string
                    user_id: string
                    x_user_id: string
                    x_username: string | null
                }[]
                SetofOptions: {
                    from: '*'
                    to: 'x_sync_connections'
                    isOneToOne: false
                    isSetofReturn: true
                }
            }
            claim_x_sync_imports: {
                Args: { p_batch_size?: number; p_lease_duration?: string }
                Returns: {
                    auth_mode: string
                    baseline_ids: Json
                    connected_at: string
                    created_at: string
                    enabled: boolean
                    import_lease_expires_at: string | null
                    import_state: Json
                    last_active_at: string
                    last_attempt_at: string | null
                    last_daily_check_on: string | null
                    last_error_message: string | null
                    last_folder_sync_at: string | null
                    last_memex_active_at: string
                    last_success_at: string | null
                    lease_expires_at: string | null
                    like_subscription_id: string | null
                    own_webhook_id: string | null
                    own_webhook_key: string | null
                    paused_at: string | null
                    posts_since_id: string | null
                    refresh_token_ciphertext: string | null
                    refresh_token_iv: string | null
                    resync_requested: boolean
                    status: string
                    updated_at: string
                    user_id: string
                    x_user_id: string
                    x_username: string | null
                }[]
                SetofOptions: {
                    from: '*'
                    to: 'x_sync_connections'
                    isOneToOne: false
                    isSetofReturn: true
                }
            }
            cleanup_stale_content_index_rows: {
                Args: {
                    p_keep_search_chunk_ids?: string[]
                    p_keep_selector_content_ids?: string[]
                    p_parent_content_entity_id: string
                    p_prune_stale_selector_rows?: boolean
                }
                Returns: {
                    deleted_search_chunk_count: number
                    deleted_selector_count: number
                }[]
            }
            commit_ai_runtime_session_checkpoint: {
                Args: {
                    p_execution_id: string
                    p_expected_generation: number
                    p_last_committed_sequence: number
                    p_lease_token: string
                    p_provider_session_id: string
                    p_session_id: string
                    p_state_bundle_checksum: string
                    p_state_bundle_path: string
                    p_status?: string
                }
                Returns: {
                    adapter_version: string
                    capability_snapshot: Json
                    connection_id: string
                    conversation_revision: number
                    created_at: string
                    id: string
                    last_committed_sequence: number
                    lease_execution_id: string | null
                    lease_expires_at: string | null
                    lease_token: string | null
                    memex_thread_id: string | null
                    provider_session_id: string | null
                    runtime_version: string
                    state_bundle_checksum: string | null
                    state_bundle_path: string | null
                    state_generation: number
                    state_mode: string
                    status: string
                    task_kind: string
                    updated_at: string
                    user_id: string
                    workspace_id: string
                }
                SetofOptions: {
                    from: '*'
                    to: 'ai_runtime_sessions'
                    isOneToOne: true
                    isSetofReturn: false
                }
            }
            commit_handoff_extraction: {
                Args: {
                    p_handoffs: Json
                    p_idempotency_key?: string
                    p_source_revision?: string
                    p_user_id?: string
                }
                Returns: Json
            }
            compact_content_search_chunk_text_batch: {
                Args: { p_after?: string; p_limit?: number }
                Returns: {
                    compacted: number
                    last_id: string
                    scanned: number
                }[]
            }
            compile_view_editor_expression: {
                Args: { p_expression: Json; p_view_id: string }
                Returns: Json
            }
            complete_handoff_processing: {
                Args: { p_handoff_id: string; p_response_metadata?: Json }
                Returns: {
                    created_at: string
                    description_markdown: string
                    destination_id: string | null
                    execution_agent_id: string
                    external_task_id: string | null
                    external_task_provider: string | null
                    external_task_registered_at: string | null
                    external_task_url: string | null
                    extraction_error: string | null
                    extraction_metadata: Json
                    extraction_status: string
                    id: string
                    last_webhook_attempt_at: string | null
                    last_webhook_error: string | null
                    preparation_attempt_count: number
                    preparation_job_status: string
                    preparation_last_error: string | null
                    preparation_lease_expires_at: string | null
                    processed_at: string | null
                    processing_error: string | null
                    processing_metadata: Json
                    processing_started_at: string | null
                    processing_target: string | null
                    processing_type: string | null
                    ready_at: string | null
                    reference_content_entity_ids: string[]
                    requested_destination_text: string | null
                    status: string
                    target_app_id: string | null
                    task_mode: string
                    thread: Json
                    timing_text: string | null
                    title: string
                    updated_at: string
                    user_id: string
                }
                SetofOptions: {
                    from: '*'
                    to: 'handoffs'
                    isOneToOne: true
                    isSetofReturn: false
                }
            }
            configure_qdrant_search_sync_scope: {
                Args: { p_full_corpus?: boolean; p_user_id?: string }
                Returns: undefined
            }
            confirm_handoffs: {
                Args: { p_handoff_ids: string[] }
                Returns: {
                    created_at: string
                    description_markdown: string
                    destination_id: string | null
                    execution_agent_id: string
                    external_task_id: string | null
                    external_task_provider: string | null
                    external_task_registered_at: string | null
                    external_task_url: string | null
                    extraction_error: string | null
                    extraction_metadata: Json
                    extraction_status: string
                    id: string
                    last_webhook_attempt_at: string | null
                    last_webhook_error: string | null
                    preparation_attempt_count: number
                    preparation_job_status: string
                    preparation_last_error: string | null
                    preparation_lease_expires_at: string | null
                    processed_at: string | null
                    processing_error: string | null
                    processing_metadata: Json
                    processing_started_at: string | null
                    processing_target: string | null
                    processing_type: string | null
                    ready_at: string | null
                    reference_content_entity_ids: string[]
                    requested_destination_text: string | null
                    status: string
                    target_app_id: string | null
                    task_mode: string
                    thread: Json
                    timing_text: string | null
                    title: string
                    updated_at: string
                    user_id: string
                }[]
                SetofOptions: {
                    from: '*'
                    to: 'handoffs'
                    isOneToOne: false
                    isSetofReturn: true
                }
            }
            count_unembedded_content: {
                Args: {
                    p_embedded_roles_by_type: Json
                    p_include_unread_pdfs: boolean
                    p_skipped_roles: string[]
                }
                Returns: number
            }
            create_handoff_destination: {
                Args: {
                    p_enabled?: boolean
                    p_label: string
                    p_metadata?: Json
                    p_system_type: string
                    p_webhook_url?: string
                }
                Returns: {
                    created_at: string
                    enabled: boolean
                    id: string
                    label: string
                    metadata: Json
                    system_type: string
                    updated_at: string
                    user_id: string
                    webhook_secret_hash: string | null
                    webhook_url: string | null
                }
                SetofOptions: {
                    from: '*'
                    to: 'handoff_destinations'
                    isOneToOne: true
                    isSetofReturn: false
                }
            }
            create_handoffs: {
                Args: { p_agent_run_id?: string; p_handoffs: Json }
                Returns: {
                    created_at: string
                    description_markdown: string
                    destination_id: string | null
                    execution_agent_id: string
                    external_task_id: string | null
                    external_task_provider: string | null
                    external_task_registered_at: string | null
                    external_task_url: string | null
                    extraction_error: string | null
                    extraction_metadata: Json
                    extraction_status: string
                    id: string
                    last_webhook_attempt_at: string | null
                    last_webhook_error: string | null
                    preparation_attempt_count: number
                    preparation_job_status: string
                    preparation_last_error: string | null
                    preparation_lease_expires_at: string | null
                    processed_at: string | null
                    processing_error: string | null
                    processing_metadata: Json
                    processing_started_at: string | null
                    processing_target: string | null
                    processing_type: string | null
                    ready_at: string | null
                    reference_content_entity_ids: string[]
                    requested_destination_text: string | null
                    status: string
                    target_app_id: string | null
                    task_mode: string
                    thread: Json
                    timing_text: string | null
                    title: string
                    updated_at: string
                    user_id: string
                }[]
                SetofOptions: {
                    from: '*'
                    to: 'handoffs'
                    isOneToOne: false
                    isSetofReturn: true
                }
            }
            create_view_with_ai: {
                Args: {
                    p_ai_filters?: Json
                    p_description?: string
                    p_editor_scope: Json
                    p_favicon?: string
                    p_title: string
                    p_user_id: string
                }
                Returns: string
            }
            decrement_user_named_entities_for_content: {
                Args: { p_content_entity_ids: string[]; p_user_id: string }
                Returns: undefined
            }
            delete_chat_thread_messages: {
                Args: {
                    p_message_ids: string[]
                    p_thread_id: string
                    p_user_id?: string
                }
                Returns: undefined
            }
            delete_handoff_destination: {
                Args: { p_destination_id: string }
                Returns: undefined
            }
            delete_view_with_ai: {
                Args: {
                    p_expected_revision?: number
                    p_user_id: string
                    p_view_id: string
                }
                Returns: undefined
            }
            dismiss_user_data_migration_completion: {
                Args: never
                Returns: string
            }
            drain_handoff: {
                Args: {
                    p_handoff_id: string
                    p_processing_target?: string
                    p_response_metadata?: Json
                }
                Returns: {
                    created_at: string
                    description_markdown: string
                    destination_id: string | null
                    execution_agent_id: string
                    external_task_id: string | null
                    external_task_provider: string | null
                    external_task_registered_at: string | null
                    external_task_url: string | null
                    extraction_error: string | null
                    extraction_metadata: Json
                    extraction_status: string
                    id: string
                    last_webhook_attempt_at: string | null
                    last_webhook_error: string | null
                    preparation_attempt_count: number
                    preparation_job_status: string
                    preparation_last_error: string | null
                    preparation_lease_expires_at: string | null
                    processed_at: string | null
                    processing_error: string | null
                    processing_metadata: Json
                    processing_started_at: string | null
                    processing_target: string | null
                    processing_type: string | null
                    ready_at: string | null
                    reference_content_entity_ids: string[]
                    requested_destination_text: string | null
                    status: string
                    target_app_id: string | null
                    task_mode: string
                    thread: Json
                    timing_text: string | null
                    title: string
                    updated_at: string
                    user_id: string
                }
                SetofOptions: {
                    from: '*'
                    to: 'handoffs'
                    isOneToOne: true
                    isSetofReturn: false
                }
            }
            enqueue_chat_thread_indexing: {
                Args: { p_thread_id: string }
                Returns: undefined
            }
            enqueue_named_entity_indexing_job: {
                Args: {
                    p_entity_id: string
                    p_indexing_generation_id: string
                    p_max_attempts?: number
                    p_user_id: string
                }
                Returns: string
            }
            enqueue_qdrant_search_content: {
                Args: { p_content_id: string }
                Returns: undefined
            }
            enqueue_qdrant_search_user_ids_sync: {
                Args: { p_content_id: string }
                Returns: undefined
            }
            expand_content_search_chunk_text_batch: {
                Args: { p_after?: string; p_limit?: number }
                Returns: {
                    expanded: number
                    last_id: string
                    scanned: number
                }[]
            }
            fail_handoff_processing: {
                Args: {
                    p_error_message: string
                    p_handoff_id: string
                    p_response_metadata?: Json
                }
                Returns: {
                    created_at: string
                    description_markdown: string
                    destination_id: string | null
                    execution_agent_id: string
                    external_task_id: string | null
                    external_task_provider: string | null
                    external_task_registered_at: string | null
                    external_task_url: string | null
                    extraction_error: string | null
                    extraction_metadata: Json
                    extraction_status: string
                    id: string
                    last_webhook_attempt_at: string | null
                    last_webhook_error: string | null
                    preparation_attempt_count: number
                    preparation_job_status: string
                    preparation_last_error: string | null
                    preparation_lease_expires_at: string | null
                    processed_at: string | null
                    processing_error: string | null
                    processing_metadata: Json
                    processing_started_at: string | null
                    processing_target: string | null
                    processing_type: string | null
                    ready_at: string | null
                    reference_content_entity_ids: string[]
                    requested_destination_text: string | null
                    status: string
                    target_app_id: string | null
                    task_mode: string
                    thread: Json
                    timing_text: string | null
                    title: string
                    updated_at: string
                    user_id: string
                }
                SetofOptions: {
                    from: '*'
                    to: 'handoffs'
                    isOneToOne: true
                    isSetofReturn: false
                }
            }
            fetch_profile: { Args: { p_user_id: string }; Returns: Json }
            fail_search_chunk_embeddings: {
                Args: { p_chunk_ids: string[]; p_error: string }
                Returns: undefined
            }
            find_chat_thread_for_agent_run: {
                Args: { p_run_id: string; p_user_id?: string }
                Returns: string
            }
            find_or_create_named_entity_by_primary_alias: {
                Args: {
                    p_canonical_name: string
                    p_extraction_certainty?: string
                    p_kind: string
                    p_normalized_primary_alias: string
                }
                Returns: {
                    canonical_name: string
                    description: string
                    disambiguation_hint: string
                    id: string
                    kind: string
                }[]
            }
            find_user_public_profile_id_by_x_user_id: {
                Args: { p_x_user_id: string }
                Returns: string
            }
            find_user_public_profile_ids_by_x_handle: {
                Args: { p_handle: string; p_limit?: number }
                Returns: {
                    user_id: string
                }[]
            }
            finish_chat_thread_indexing_job: {
                Args: {
                    p_claim_id: string
                    p_error?: string
                    p_retry_delay?: string
                    p_succeeded: boolean
                    p_thread_id: string
                }
                Returns: boolean
            }
            finish_qdrant_search_sync: {
                Args: {
                    p_claim_id: string
                    p_error?: string
                    p_success: boolean
                }
                Returns: undefined
            }
            get_accessible_chat_thread_with_references: {
                Args: { p_thread_id: string }
                Returns: {
                    payload: Json
                }[]
            }
            get_accessible_content_entity_tag_relationships: {
                Args: {
                    p_content_entity_ids: string[]
                    p_source_user_ids?: string[]
                    p_user_id: string
                }
                Returns: {
                    confidence: number
                    content_entity_id: string
                    tag_id: string
                    user_id: string
                }[]
            }
            get_accessible_content_entity_tags: {
                Args: {
                    p_content_entity_ids: string[]
                    p_source_user_ids?: string[]
                    p_user_id: string
                }
                Returns: {
                    content_entity_id: string
                    tag_ids: string[]
                    tag_ratings: Json
                }[]
            }
            get_accessible_shared_note_sources_for_current_user: {
                Args: never
                Returns: Json
            }
            get_accessible_shared_note_sources_for_current_user_for_content: {
                Args: { p_current_content_entity_id?: string }
                Returns: Json
            }
            get_active_runtime_mcp_token: {
                Args: { p_token_hash: string }
                Returns: {
                    execution_id: string
                    expires_at: string
                    revoked_at: string
                    scopes: string[]
                    user_id: string
                }[]
            }
            get_ai_chat_context_references_for_targets: {
                Args: {
                    p_target_content_entity_ids: string[]
                    p_user_id: string
                }
                Returns: {
                    created_at: string
                    external_id: string
                    metadata: Json
                    relationship_type: Database['public']['Enums']['content_entity_relationship_type']
                    source_id: string
                    source_type: string
                    source_user_id: string
                    target_id: string
                    updated_at: string
                }[]
            }
            get_annotation_relationship_context: {
                Args: { p_annotation_ids: string[] }
                Returns: {
                    referenced_content_id: string
                    referenced_payload: Json
                    referenced_visibility: string
                    relationship_type: string
                    source_annotation_id: string
                    source_payload: Json
                }[]
            }
            get_annotation_relationship_targets: {
                Args: { p_target_content_ids: string[]; p_user_id: string }
                Returns: {
                    target_id: string
                }[]
            }
            get_content_embedding_queue_summary: {
                Args: { p_entity_id: string }
                Returns: {
                    active: number
                    cancelled: number
                    completed: number
                    failed: number
                    failed_chunk_id: string
                    failed_error: string
                    last_error: string
                    last_error_chunk_id: string
                    total: number
                }[]
            }
            get_content_entities: {
                Args: {
                    p_content_types?: string[]
                    p_entity_ids?: string[]
                    p_include_selectors?: boolean
                    p_user_id: string
                }
                Returns: {
                    payload: Json
                }[]
            }
            get_content_entities_search_hydration: {
                Args: {
                    p_content_types?: string[]
                    p_entity_ids?: string[]
                    p_include_selectors?: boolean
                    p_user_id: string
                }
                Returns: {
                    payload: Json
                }[]
            }
            get_content_ids_by_tags: {
                Args: {
                    p_match_strategy?: string
                    p_tag_ids: string[]
                    p_user_ids?: string[]
                }
                Returns: {
                    content_id: string
                }[]
            }
            get_content_processing_transcription_progress: {
                Args: { p_request_id: string }
                Returns: Json
            }
            get_content_processing_wait_status: {
                Args: { p_request_id: string }
                Returns: {
                    auto_tagging_status: string
                    content_entity_id: string
                    content_type: string
                    current_stage: string
                    enrichment_status: string
                    fetch_status: string
                    indexing_status: string
                    last_error_message: string
                    last_error_stage: string
                    overall_status: string
                    request_id: string
                    updated_at: string
                }[]
            }
            get_current_user_page_annotations: {
                Args: {
                    p_content_entity_ids: string[]
                    p_include_relationships?: boolean
                    p_selector_scope?: string
                }
                Returns: {
                    content_entity_id: string
                    payload: Json
                    quote_count: number
                    referenced_content_id: string
                    referenced_payload: Json
                    referenced_visibility: string
                    relationship_type: string
                    reply_count: number
                    root_content_entity_id: string
                    shared_note_sources: Json
                    shared_resource_id: string
                    source_annotation_id: string
                    source_payload: Json
                }[]
            }
            get_current_user_page_annotations_grouped: {
                Args: {
                    p_content_entity_ids: string[]
                    p_current_content_entity_id?: string
                    p_include_relationships?: boolean
                    p_selector_scope?: string
                }
                Returns: Json
            }
            get_current_user_page_annotations_without_reference_metadata: {
                Args: {
                    p_content_entity_ids: string[]
                    p_include_relationships?: boolean
                    p_selector_scope?: string
                }
                Returns: {
                    content_entity_id: string
                    payload: Json
                    quote_count: number
                    referenced_content_id: string
                    referenced_payload: Json
                    referenced_visibility: string
                    relationship_type: string
                    reply_count: number
                    root_content_entity_id: string
                    source_annotation_id: string
                    source_payload: Json
                }[]
            }
            get_entity_payload: {
                Args: { p_library_id: string; p_user_id: string }
                Returns: Json
            }
            get_latest_content_entities_for_search: {
                Args: {
                    p_limit?: number
                    p_offset?: number
                    p_sort_by?: string
                    p_user_id: string
                }
                Returns: {
                    payload: Json
                }[]
            }
            get_migration_processing_summary: {
                Args: { p_run_id: string }
                Returns: {
                    completed: number
                    failed: number
                    item_kind: string
                    pending: number
                    total: number
                }[]
            }
            get_my_recent_searches: {
                Args: { p_before?: string; p_limit?: number }
                Returns: Json
            }
            get_my_search_performance_summary: {
                Args: { p_days?: number }
                Returns: Json
            }
            get_named_entity_backfill_candidates: {
                Args: {
                    p_after_library_id?: string
                    p_content_id?: string
                    p_content_type?: string
                    p_limit?: number
                    p_missing_only?: boolean
                    p_user_id: string
                }
                Returns: {
                    content_entity_id: string
                    content_metadata: Json
                    content_type: string
                    library_id: string
                    user_id: string
                }[]
            }
            get_non_private_content_entities_by_ids: {
                Args: { p_entity_ids?: string[]; p_user_id: string }
                Returns: {
                    payload: Json
                }[]
            }
            get_openrouter_models_by_ids: {
                Args: { p_model_ids: string[]; p_require_tools?: boolean }
                Returns: {
                    benchmark_elo: number
                    context_window_tokens: number
                    id: string
                    input_modalities: string[]
                    input_price_per_million: number
                    name: string
                    output_modalities: string[]
                    output_price_per_million: number
                    popularity_rank: number
                    provider: string
                    refreshed_at: string
                    release_date_unix_seconds: number
                    supports_thinking: boolean
                    supports_tools: boolean
                }[]
            }
            get_page_annotations_grouped_for_service_user: {
                Args: {
                    p_content_entity_ids: string[]
                    p_current_content_entity_id?: string
                    p_include_relationships?: boolean
                    p_selector_scope?: string
                    p_user_id: string
                }
                Returns: Json
            }
            get_personal_page_status: {
                Args: {
                    p_content_types?: string[]
                    p_external_id: string
                    p_legacy_web_id?: string
                    p_normalized_url: string
                    p_web_id?: string
                }
                Returns: {
                    note_count: number
                    page: Json
                }[]
            }
            get_qdrant_search_content_user_ids_batch: {
                Args: { p_content_ids: string[] }
                Returns: Json
            }
            get_qdrant_search_sync_source_v2: {
                Args: { p_after?: string; p_claim_id: string; p_limit?: number }
                Returns: Json
            }
            get_references_for_library_entry: {
                Args: { p_library_id: string; p_user_id: string }
                Returns: {
                    content_id: string
                    created_at: string
                    entity_id: string
                    entity_metadata: Json
                    entity_type: string
                    entity_user_id: string
                    external_id: string
                    library_id: string
                    reference_level: number
                    tag_ids: string[]
                    updated_at: string
                }[]
            }
            get_scoped_named_entity_ids: {
                Args: { p_search_params: Json }
                Returns: {
                    named_entity_id: string
                }[]
            }
            get_search_annotation_extra_entities: {
                Args: {
                    p_annotation_library_ids?: string[]
                    p_result_content_ids?: string[]
                    p_user_id: string
                }
                Returns: {
                    payload: Json
                    referenced_content_id: string
                    result_id: string
                }[]
            }
            get_search_annotation_related_entities: {
                Args: {
                    p_annotation_library_ids?: string[]
                    p_result_content_ids?: string[]
                    p_user_id: string
                }
                Returns: {
                    payload: Json
                    referenced_content_id: string
                    result_id: string
                }[]
            }
            get_search_related_annotations_for_results: {
                Args: { p_target_content_ids?: string[]; p_user_id: string }
                Returns: {
                    annotation_library_id: string
                    payload: Json
                    target_content_id: string
                }[]
            }
            get_search_result_note_presence: {
                Args: {
                    p_result_content_entity_ids: string[]
                    p_user_id?: string
                }
                Returns: {
                    others_have_annotations: boolean
                    others_have_references: boolean
                    others_have_replies: boolean
                    own_has_annotations: boolean
                    own_has_references: boolean
                    own_has_replies: boolean
                    result_content_entity_id: string
                }[]
            }
            get_social_page_annotations: {
                Args: {
                    p_content_entity_ids: string[]
                    p_include_relationships?: boolean
                    p_selector_scope?: string
                }
                Returns: {
                    content_entity_id: string
                    payload: Json
                    quote_count: number
                    referenced_content_id: string
                    referenced_payload: Json
                    referenced_visibility: string
                    relationship_type: string
                    reply_count: number
                    root_content_entity_id: string
                    shared_note_sources: Json
                    shared_resource_id: string
                    source_annotation_id: string
                    source_payload: Json
                }[]
            }
            get_thread_with_references: {
                Args: { p_thread_id: string; p_user_id: string }
                Returns: {
                    payload: Json
                }[]
            }
            get_user_profile_public_fields: {
                Args: { p_user_id: string }
                Returns: {
                    bio: string
                    memex_handle: string
                    name: string
                    social_links: Json
                    twitter_handle: string
                }[]
            }
            get_visible_page_annotations_without_reference_metadata: {
                Args: {
                    p_content_entity_ids: string[]
                    p_include_relationships?: boolean
                    p_selector_scope?: string
                }
                Returns: {
                    content_entity_id: string
                    payload: Json
                    quote_count: number
                    referenced_content_id: string
                    referenced_payload: Json
                    referenced_visibility: string
                    relationship_type: string
                    reply_count: number
                    root_content_entity_id: string
                    source_annotation_id: string
                    source_payload: Json
                }[]
            }
            handoff_thread_final_text: {
                Args: { p_thread: Json }
                Returns: string
            }
            handoff_thread_with_final_text: {
                Args: { p_text: string; p_thread: Json; p_updated_at?: string }
                Returns: Json
            }
            has_prior_content_index_rows: {
                Args: {
                    p_parent_content_entity_id: string
                    p_prune_stale_selector_rows?: boolean
                }
                Returns: boolean
            }
            hybrid_search_v2: {
                Args: {
                    p_anchor_embeddings?: Json
                    p_anchor_groups?: Json
                    p_content_entity_ids?: string[]
                    p_content_types?: string[]
                    p_date_basis?: string
                    p_include_notes?: Json
                    p_include_user_library?: boolean
                    p_limit?: number
                    p_offset?: number
                    p_people_search_terms?: string[]
                    p_phrase_groups?: Json
                    p_query_embedding?: string
                    p_query_text?: string
                    p_query_text_match_mode?: string
                    p_ranking_config?: Json
                    p_relevance_threshold?: number
                    p_scope_expression?: Json
                    p_sort_by?: string
                    p_tag_ids?: string[]
                    p_tag_match_strategy?: string
                    p_time_end?: string
                    p_time_start?: string
                    p_user_id: string
                    p_view_ids?: string[]
                }
                Returns: {
                    fts_score: number
                    matched_source_content_id: string
                    matched_source_content_matches: Json
                    payload: Json
                    reference_relationships: Json
                    referenced_entity_payloads: Json
                    vector_score: number
                }[]
            }
            hybrid_search_v2_internal: {
                Args: {
                    p_anchor_embeddings?: Json
                    p_anchor_groups?: Json
                    p_content_entity_ids?: string[]
                    p_content_types?: string[]
                    p_date_basis?: string
                    p_include_notes?: Json
                    p_include_user_library?: boolean
                    p_limit?: number
                    p_offset?: number
                    p_people_search_terms?: string[]
                    p_phrase_groups?: Json
                    p_query_embedding?: string
                    p_query_text?: string
                    p_query_text_match_mode?: string
                    p_ranking_config?: Json
                    p_relevance_threshold?: number
                    p_scope_expression?: Json
                    p_sort_by?: string
                    p_tag_ids?: string[]
                    p_tag_match_strategy?: string
                    p_time_end?: string
                    p_time_start?: string
                    p_user_id: string
                    p_view_ids?: string[]
                }
                Returns: {
                    fts_score: number
                    matched_source_content_id: string
                    matched_source_content_matches: Json
                    payload: Json
                    reference_relationships: Json
                    referenced_entity_payloads: Json
                    vector_score: number
                }[]
            }
            invalidate_openrouter_credential: {
                Args: { p_expected_iv: string; p_user_id: string }
                Returns: undefined
            }
            is_memex_handle_available: {
                Args: { p_current_user_id?: string; p_handle: string }
                Returns: boolean
            }
            lexical_search_v2: {
                Args: {
                    p_anchor_groups?: Json
                    p_content_entity_ids?: string[]
                    p_content_types?: string[]
                    p_date_basis?: string
                    p_include_notes?: Json
                    p_include_user_library?: boolean
                    p_limit?: number
                    p_offset?: number
                    p_people_search_terms?: string[]
                    p_phrase_groups?: Json
                    p_query_text?: string
                    p_query_text_match_mode?: string
                    p_ranking_config?: Json
                    p_relevance_threshold?: number
                    p_scope_expression?: Json
                    p_sort_by?: string
                    p_tag_ids?: string[]
                    p_tag_match_strategy?: string
                    p_time_end?: string
                    p_time_start?: string
                    p_user_id: string
                    p_view_ids?: string[]
                }
                Returns: {
                    fts_score: number
                    matched_source_content_id: string
                    matched_source_content_matches: Json
                    payload: Json
                    reference_relationships: Json
                    referenced_entity_payloads: Json
                    vector_score: number
                }[]
            }
            lexical_search_v2_internal: {
                Args: {
                    p_anchor_groups?: Json
                    p_content_entity_ids?: string[]
                    p_content_types?: string[]
                    p_include_notes?: Json
                    p_include_user_library?: boolean
                    p_limit?: number
                    p_offset?: number
                    p_people_search_terms?: string[]
                    p_phrase_groups?: Json
                    p_query_text?: string
                    p_query_text_match_mode?: string
                    p_ranking_config?: Json
                    p_relevance_threshold?: number
                    p_scope_expression?: Json
                    p_sort_by?: string
                    p_tag_ids?: string[]
                    p_tag_match_strategy?: string
                    p_time_end?: string
                    p_time_start?: string
                    p_user_id: string
                    p_view_ids?: string[]
                }
                Returns: {
                    fts_score: number
                    matched_source_content_id: string
                    matched_source_content_matches: Json
                    payload: Json
                    reference_relationships: Json
                    referenced_entity_payloads: Json
                    vector_score: number
                }[]
            }
            list_accessible_views: { Args: never; Returns: Json }
            list_available_openrouter_models: {
                Args: { p_require_tools?: boolean }
                Returns: {
                    benchmark_elo: number
                    context_window_tokens: number
                    id: string
                    input_modalities: string[]
                    input_price_per_million: number
                    name: string
                    output_modalities: string[]
                    output_price_per_million: number
                    popularity_rank: number
                    provider: string
                    refreshed_at: string
                    release_date_unix_seconds: number
                    supports_thinking: boolean
                    supports_tools: boolean
                }[]
            }
            list_chat_thread_first_references: {
                Args: { thread_ids: string[] }
                Returns: {
                    first_reference_title: string | null
                    thread_id: string
                }[]
            }
            list_chat_thread_history: {
                Args: {
                    after_created_at?: string
                    after_id?: string
                    current_content_entity_id?: string
                    result_limit?: number
                }
                Returns: {
                    created_at: string
                    first_reference_title: string | null
                    id: string
                    title: string | null
                    updated_at: string
                    user_id: string
                }[]
            }
            list_chat_thread_messages: {
                Args: {
                    p_limit?: number
                    p_message_ids?: string[]
                    p_offset?: number
                    p_user_id?: string
                }
                Returns: Json
            }
            list_handoff_destinations: {
                Args: never
                Returns: {
                    created_at: string
                    enabled: boolean
                    id: string
                    label: string
                    metadata: Json
                    system_type: string
                    updated_at: string
                    user_id: string
                    webhook_secret_hash: string | null
                    webhook_url: string | null
                }[]
                SetofOptions: {
                    from: '*'
                    to: 'handoff_destinations'
                    isOneToOne: false
                    isSetofReturn: true
                }
            }
            list_handoffs: {
                Args: {
                    p_created_at_from?: string
                    p_created_at_to?: string
                    p_cursor_updated_at?: string
                    p_day?: string
                    p_limit?: number
                    p_ready_only?: boolean
                    p_reference_content_entity_id?: string
                    p_requested_destination_text?: string
                    p_status?: string
                    p_user_id?: string
                }
                Returns: {
                    created_at: string
                    description_markdown: string
                    destination_id: string | null
                    execution_agent_id: string
                    external_task_id: string | null
                    external_task_provider: string | null
                    external_task_registered_at: string | null
                    external_task_url: string | null
                    extraction_error: string | null
                    extraction_metadata: Json
                    extraction_status: string
                    id: string
                    last_webhook_attempt_at: string | null
                    last_webhook_error: string | null
                    preparation_attempt_count: number
                    preparation_job_status: string
                    preparation_last_error: string | null
                    preparation_lease_expires_at: string | null
                    processed_at: string | null
                    processing_error: string | null
                    processing_metadata: Json
                    processing_started_at: string | null
                    processing_target: string | null
                    processing_type: string | null
                    ready_at: string | null
                    reference_content_entity_ids: string[]
                    requested_destination_text: string | null
                    status: string
                    target_app_id: string | null
                    task_mode: string
                    thread: Json
                    timing_text: string | null
                    title: string
                    updated_at: string
                    user_id: string
                }[]
                SetofOptions: {
                    from: '*'
                    to: 'handoffs'
                    isOneToOne: false
                    isSetofReturn: true
                }
            }
            list_library_resources: { Args: { p_scope?: Json }; Returns: Json }
            mark_qdrant_search_content_indexed: {
                Args: { p_content_id: string; p_revision: number }
                Returns: undefined
            }
            memex_accessible_content_ids: {
                Args: {
                    p_content_ids: string[]
                    p_include_library?: boolean
                    p_user_id: string
                }
                Returns: string[]
            }
            memex_accessible_tagged_content_ids: {
                Args: { p_tag_ids: string[]; p_user_id: string }
                Returns: {
                    content_id: string
                }[]
            }
            memex_apply_billing_webhook_entitlements: {
                Args: {
                    p_current_plan_id?: string
                    p_event_key: string
                    p_event_type: string
                    p_lemonsqueezy_id?: string
                    p_product_id: string
                    p_provider: string
                    p_resource_id: string
                    p_self_host_preordered_at_ms?: number
                    p_set_usage_balance_subscription_micros?: number
                    p_status?: string
                    p_updated_at_ms?: number
                    p_usage_balance_payg_micros_delta?: number
                    p_user_id: string
                }
                Returns: {
                    applied: boolean
                    superseded: boolean
                }[]
            }
            memex_auto_tagging_condition_sql: {
                Args: { p_depth?: number; p_expression: Json }
                Returns: string
            }
            memex_browse_reference_ids: {
                Args: { p_id: string; p_metadata: Json; p_type: string }
                Returns: {
                    target_id: string
                }[]
            }
            memex_build_content_entity_payload: {
                Args: {
                    p_content_entity_id: string
                    p_library_id?: string
                    p_user_id: string
                }
                Returns: Json
            }
            memex_build_lightweight_content_entity_payload: {
                Args: {
                    p_content_entity_id: string
                    p_library_id?: string
                    p_user_id: string
                }
                Returns: Json
            }
            memex_build_recent_content_entity_payload: {
                Args: {
                    p_content_entity_id: string
                    p_library_id: string
                    p_user_id: string
                }
                Returns: Json
            }
            memex_calculate_user_media_storage_bytes: {
                Args: { p_user_id: string }
                Returns: {
                    bucket_id: string
                    object_count: number
                    total_bytes: number
                }[]
            }
            memex_charge_monthly_media_storage_usage_balance: {
                Args: { p_started_at?: string }
                Returns: {
                    charged: boolean
                    reason: string
                    total_bytes: number
                    usage_micros: number
                    user_id: string
                }[]
            }
            memex_compose_recent_content_entity_payload: {
                Args: {
                    p_content_id: string
                    p_content_type: string
                    p_created_at: string
                    p_external_id: string
                    p_library_id: string
                    p_metadata: Json
                    p_tag_ids: string[]
                    p_updated_at: string
                    p_user_id: string
                }
                Returns: Json
            }
            memex_connect_self_hosted_cloud: {
                Args: {
                    p_instance_id: string
                    p_now_ms: number
                    p_token_digest: string
                    p_user_id: string
                }
                Returns: undefined
            }
            memex_connect_self_hosted_content: {
                Args: {
                    p_instance_id: string
                    p_instance_url: string
                    p_now_ms: number
                    p_token_digest: string
                    p_user_id: string
                }
                Returns: undefined
            }
            memex_consume_user_usage_balance: {
                Args: {
                    p_updated_at_ms: number
                    p_usage_micros: number
                    p_user_id: string
                }
                Returns: {
                    reason: string
                    success: boolean
                    usage_balance_payg_micros: number
                    usage_balance_subscription_micros: number
                }[]
            }
            memex_content_entity_needs_enrichment: {
                Args: {
                    p_external_id: string
                    p_metadata: Json
                    p_type: string
                }
                Returns: boolean
            }
            memex_content_entity_published_at: {
                Args: { p_metadata: Json }
                Returns: string
            }
            memex_delete_page_content_and_library_link: {
                Args: { p_content_id: string; p_user_id: string }
                Returns: {
                    id: string
                }[]
            }
            memex_delete_user_library_links: {
                Args: { p_content_ids: string[]; p_user_id: string }
                Returns: undefined
            }
            memex_direct_library_save_charge_micros: {
                Args: { p_content_entity_id: string }
                Returns: number
            }
            memex_disconnect_self_hosted_cloud: {
                Args: { p_token_digest: string }
                Returns: undefined
            }
            memex_expire_v1_customer_free_years: {
                Args: never
                Returns: number
            }
            memex_get_accessible_content_entity_tag_rating_relationships: {
                Args: {
                    p_content_entity_ids: string[]
                    p_source_user_ids?: string[]
                    p_user_id: string
                }
                Returns: {
                    confidence: number
                    content_entity_id: string
                    tag_id: string
                    user_id: string
                }[]
            }
            memex_get_current_user_boot_bundle: {
                Args: { p_default_openrouter_model_ids?: string[] }
                Returns: Json
            }
            memex_get_current_user_entitlements: { Args: never; Returns: Json }
            memex_get_current_user_memex_handle: {
                Args: never
                Returns: {
                    memex_handle: string
                    user_id: string
                }[]
            }
            memex_get_current_user_openrouter_credential_status: {
                Args: never
                Returns: Json
            }
            memex_get_current_user_profile_version: {
                Args: never
                Returns: {
                    beta_channel: boolean
                    updated_at: string
                    user_id: string
                }[]
            }
            memex_get_current_user_settings: {
                Args: { p_default_openrouter_model_ids?: string[] }
                Returns: Json
            }
            memex_get_model_credit_balance: {
                Args: { p_user_id?: string }
                Returns: {
                    available_micros: number
                    deficit_micros: number
                    reserved_micros: number
                }[]
            }
            memex_get_named_entity_content_ids: {
                Args: {
                    p_content_entity_ids?: string[]
                    p_named_entity_ids: string[]
                    p_user_id: string
                }
                Returns: string[]
            }
            memex_get_openrouter_shortlist_details: {
                Args: { p_ai_chat: Json; p_default_model_ids?: string[] }
                Returns: Json
            }
            memex_get_page_user_profile: {
                Args: { p_default_openrouter_model_ids?: string[] }
                Returns: {
                    beta_channel: boolean
                    bio: string
                    display_name: string
                    entitlements: Json
                    featurebase_jwt_token: string
                    featurebase_signed_up: boolean
                    is_admin: boolean
                    likely_time_zone: string
                    likely_time_zone_source: string
                    memex_handle: string
                    metadata: Json
                    onboarding_path: Json
                    settings: Json
                    signup_ip_address: string
                    signup_ip_address_source: string
                    updated_at: string
                    user_id: string
                }[]
            }
            memex_grant_model_credits: {
                Args: {
                    p_amount_micros: number
                    p_funding_key: string
                    p_metadata?: Json
                    p_provider: string
                    p_provider_payment_id?: string
                    p_user_id: string
                }
                Returns: {
                    amount_micros: number
                    available_micros: number
                    available_micros_granted: number
                    deficit_micros: number
                    funding_lot_id: string
                    reason: string
                    reserved_micros: number
                    success: boolean
                }[]
            }
            memex_grant_v1_customer_free_year: {
                Args: { p_now_ms?: number; p_user_id: string }
                Returns: {
                    applied: boolean
                    expires_at_ms: number
                }[]
            }
            memex_hybrid_search_result_row: {
                Args: {
                    p_fts_score: number
                    p_matched_source_content_id: string
                    p_matched_source_content_matches?: Json
                    p_payload: Json
                    p_vector_score: number
                }
                Returns: {
                    fts_score: number
                    matched_source_content_id: string
                    matched_source_content_matches: Json
                    payload: Json
                    vector_score: number
                }[]
            }
            memex_library_browse_page: {
                Args: {
                    p_cursor_created_at?: string
                    p_cursor_id?: string
                    p_excluded_content_types?: string[]
                    p_limit?: number
                    p_offset?: number
                    p_user_id: string
                }
                Returns: {
                    fts_score: number
                    matched_source_content_id: string
                    matched_source_content_matches: Json
                    payload: Json
                    reference_relationships: Json
                    referenced_entity_payloads: Json
                    vector_score: number
                }[]
            }
            memex_library_browse_references: {
                Args: {
                    p_include_notes: Json
                    p_page_ids: string[]
                    p_user_id: string
                }
                Returns: {
                    reference_relationships: Json
                    referenced_entity_payloads: Json
                    result_id: string
                }[]
            }
            memex_normalize_named_entity_text: {
                Args: { value: string }
                Returns: string
            }
            memex_normalize_search_text: {
                Args: { p_text: string }
                Returns: string
            }
            memex_patch_user_entitlements: {
                Args: {
                    p_current_plan_id?: string
                    p_lemonsqueezy_id?: string
                    p_self_host_preordered_at_ms?: number
                    p_set_usage_balance_payg_micros?: number
                    p_set_usage_balance_subscription_micros?: number
                    p_status?: string
                    p_updated_at_ms?: number
                    p_usage_balance_payg_micros_delta?: number
                    p_usage_balance_subscription_micros_delta?: number
                    p_user_id: string
                }
                Returns: {
                    created_at_ms: number
                    current_plan_id: string
                    lemonsqueezy_id: string
                    status: string
                    updated_at_ms: number
                    usage_balance_payg_micros: number
                    usage_balance_subscription_micros: number
                }[]
            }
            memex_poll_obsidian_imports: {
                Args: {
                    p_limit?: number
                    p_rules: Json
                    p_since_updated_at: string
                }
                Returns: Json
            }
            memex_release_expired_self_hosted_content_fetches: {
                Args: { p_now_ms: number; p_user_id: string }
                Returns: undefined
            }
            memex_replace_content_relationship_target: {
                Args: {
                    p_relationship_type: string
                    p_source_id: string
                    p_target_id: string
                }
                Returns: undefined
            }
            memex_reserve_self_hosted_content_fetch: {
                Args: {
                    p_fingerprint: string
                    p_instance_id: string
                    p_now_ms: number
                    p_request_id: string
                    p_usage_micros: number
                    p_user_id: string
                }
                Returns: {
                    remaining_usage_micros: number
                    response_payload: Json
                    status: string
                    usage_micros: number
                }[]
            }
            memex_reset_lifetime_member_subscription_usage_balance: {
                Args: never
                Returns: number
            }
            memex_resolve_self_hosted_cloud: {
                Args: { p_token_digest: string }
                Returns: {
                    instance_id: string
                    user_id: string
                }[]
            }
            memex_resolve_self_hosted_content_credential: {
                Args: { p_token_digest: string }
                Returns: {
                    instance_id: string
                    instance_url: string
                    user_id: string
                }[]
            }
            memex_sanitize_user_settings_for_page_cache: {
                Args: { p_settings: Json }
                Returns: Json
            }
            memex_save_user_library_entry: {
                Args: {
                    p_charge_micros?: number
                    p_content_entity_id: string
                    p_created_at?: string
                    p_skip_daily_save_quota?: boolean
                    p_user_id: string
                    p_user_library_id: string
                }
                Returns: {
                    insufficient_usage_balance: boolean
                    is_new: boolean
                    library_id: string
                }[]
            }
            memex_search_config_get_float: {
                Args: { p_config: Json; p_default: number; p_path: string[] }
                Returns: number
            }
            memex_search_exact_term_regex: {
                Args: { p_normalized_term: string }
                Returns: string
            }
            memex_search_lexical_candidate_query: {
                Args: { p_base: unknown; p_concept_groups: Json }
                Returns: unknown
            }
            memex_search_result_note_references: {
                Args: {
                    p_include_notes?: Json
                    p_result_content_entity_id: string
                    p_user_id: string
                }
                Returns: {
                    reference_relationships: Json
                    referenced_entity_payloads: Json
                }[]
            }
            memex_search_social_backlinks: {
                Args: { p_target_ids: string[]; p_user_id: string }
                Returns: {
                    reference_relationships: Json
                    referenced_entity_payloads: Json
                    target_id: string
                }[]
            }
            memex_search_view_expression_content_ids: {
                Args: {
                    p_expression: Json
                    p_tag_user_ids: string[]
                    p_universe_content_ids: string[]
                    p_view_owner_id: string
                }
                Returns: {
                    content_id: string
                }[]
            }
            memex_search_view_positive_tag_ids: {
                Args: { p_expression: Json }
                Returns: {
                    tag_id: string
                }[]
            }
            memex_set_model_credit_funding_reversal: {
                Args: {
                    p_cumulative_reversed_micros: number
                    p_funding_key: string
                    p_provider: string
                    p_reason: string
                    p_reversal_key: string
                }
                Returns: {
                    available_micros: number
                    cumulative_reversed_micros: number
                    deficit_micros: number
                    funding_lot_id: string
                    reason: string
                    reserved_micros: number
                    success: boolean
                }[]
            }
            memex_settle_self_hosted_content_fetch: {
                Args: {
                    p_instance_id: string
                    p_now_ms: number
                    p_request_id: string
                    p_response_payload: Json
                    p_success: boolean
                    p_user_id: string
                }
                Returns: {
                    remaining_usage_micros: number
                    response_payload: Json
                    status: string
                    usage_micros: number
                }[]
            }
            memex_should_skip_content_entity_indexing: {
                Args: never
                Returns: boolean
            }
            memex_storage_quota: { Args: { p_request: Json }; Returns: Json }
            memex_strip_recent_content_entity_metadata: {
                Args: { p_metadata: Json }
                Returns: Json
            }
            memex_trim_search_result_metadata: {
                Args: { p_content_type: string; p_metadata: Json }
                Returns: Json
            }
            memex_update_content_processing_request: {
                Args: {
                    p_ai_connection_unavailable?: Json
                    p_keep_failed_status?: boolean
                    p_patch?: Json
                    p_reconcile?: boolean
                    p_request_id: string
                    p_result_patch?: Json
                }
                Returns: boolean
            }
            memex_user_can_read_tag: {
                Args: { p_tag_id: string; p_user_id: string }
                Returns: boolean
            }
            memex_web_content_domain: {
                Args: { p_metadata: Json }
                Returns: string
            }
            memex_write_content_entity_metadata: {
                Args: {
                    p_content_entity_id: string
                    p_metadata: Json
                    p_previous_metadata: Json
                    p_status?: string
                    p_updated_at: string
                    p_write_keys: string[]
                }
                Returns: undefined
            }
            merge_named_entities: {
                Args: {
                    p_allow_kind_mismatch?: boolean
                    p_source_entity_id: string
                    p_target_entity_id: string
                }
                Returns: {
                    aliases_upserted: number
                    chunk_mentions_upserted: number
                    content_links_upserted: number
                    feedback_updated: number
                    source_deleted: boolean
                    source_entity_id: string
                    target_entity_id: string
                }[]
            }
            named_entity_extraction_certainty_rank: {
                Args: { p_extraction_certainty: string }
                Returns: number
            }
            patch_content_entity_media_entry: {
                Args: {
                    p_content_entity_id: string
                    p_media_index: number
                    p_media_patch: Json
                }
                Returns: undefined
            }
            persist_ai_runtime_chat_messages: {
                Args: {
                    p_execution_id: string
                    p_messages: Json
                    p_session_id: string
                    p_thread_id: string
                    p_user_id: string
                }
                Returns: boolean
            }
            persist_ai_runtime_chat_state: {
                Args: {
                    p_created_at?: string
                    p_delete_execution?: boolean
                    p_execution_id: string
                    p_execution_state?: Json
                    p_expected_revision?: number
                    p_idempotency_key?: string
                    p_metadata: Json
                    p_session_id: string
                    p_thread_id: string
                    p_user_id?: string
                }
                Returns: boolean
            }
            persist_chat_thread_execution: {
                Args: {
                    p_delete?: boolean
                    p_execution_state: Json
                    p_expected_run_id?: string
                    p_thread_id: string
                    p_user_id?: string
                }
                Returns: Json
            }
            persist_chat_thread_messages: {
                Args: {
                    p_messages: Json
                    p_thread_id: string
                    p_user_id?: string
                }
                Returns: undefined
            }
            persist_chat_thread_state: {
                Args: {
                    p_created_at?: string
                    p_delete_execution?: boolean
                    p_execution_state?: Json
                    p_expected_revision?: number
                    p_idempotency_key?: string
                    p_metadata: Json
                    p_thread_id: string
                    p_user_id?: string
                }
                Returns: Json
            }
            persist_content_index_chunk_batch: {
                Args: {
                    p_anchor_rows?: Json
                    p_embedding_jobs?: Json
                    p_parent_content_entity_id: string
                    p_relationship_rows?: Json
                    p_search_chunk_rows?: Json
                    p_selector_rows?: Json
                    p_store_context_only?: boolean
                    p_user_id: string
                }
                Returns: {
                    anchor_count: number
                    embedding_job_count: number
                    relationship_count: number
                    search_chunk_count: number
                    selector_count: number
                }[]
            }
            persist_handoff_thread_state: {
                Args: {
                    p_created_at?: string
                    p_delete_execution?: boolean
                    p_execution_state?: Json
                    p_expected_revision?: number
                    p_idempotency_key?: string
                    p_metadata: Json
                    p_thread_id: string
                    p_user_id?: string
                }
                Returns: Json
            }
            qdrant_hybrid_search_v1: {
                Args: {
                    p_anchor_embeddings?: Json
                    p_anchor_groups?: Json
                    p_content_entity_ids?: string[]
                    p_content_types?: string[]
                    p_date_basis?: string
                    p_include_notes?: Json
                    p_include_user_library?: boolean
                    p_limit?: number
                    p_offset?: number
                    p_people_search_terms?: string[]
                    p_phrase_groups?: Json
                    p_query_embedding?: string
                    p_query_text?: string
                    p_query_text_match_mode?: string
                    p_ranking_config?: Json
                    p_relevance_threshold?: number
                    p_scope_expression?: Json
                    p_sort_by?: string
                    p_tag_ids?: string[]
                    p_tag_match_strategy?: string
                    p_time_end?: string
                    p_time_start?: string
                    p_user_id: string
                    p_view_ids?: string[]
                }
                Returns: {
                    fts_score: number
                    matched_source_content_id: string
                    matched_source_content_matches: Json
                    payload: Json
                    reference_relationships: Json
                    referenced_entity_payloads: Json
                    vector_score: number
                }[]
            }
            qdrant_hybrid_search_v1_internal: {
                Args: {
                    p_anchor_embeddings?: Json
                    p_anchor_groups?: Json
                    p_content_entity_ids?: string[]
                    p_content_types?: string[]
                    p_date_basis?: string
                    p_include_notes?: Json
                    p_include_user_library?: boolean
                    p_limit?: number
                    p_offset?: number
                    p_people_search_terms?: string[]
                    p_phrase_groups?: Json
                    p_query_embedding?: string
                    p_query_text?: string
                    p_query_text_match_mode?: string
                    p_ranking_config?: Json
                    p_relevance_threshold?: number
                    p_scope_expression?: Json
                    p_sort_by?: string
                    p_tag_ids?: string[]
                    p_tag_match_strategy?: string
                    p_time_end?: string
                    p_time_start?: string
                    p_user_id: string
                    p_view_ids?: string[]
                }
                Returns: {
                    fts_score: number
                    matched_source_content_id: string
                    matched_source_content_matches: Json
                    payload: Json
                    reference_relationships: Json
                    referenced_entity_payloads: Json
                    vector_score: number
                }[]
            }
            qdrant_rerank_candidates_v1: {
                Args: {
                    p_anchor_embeddings?: Json
                    p_anchor_groups?: Json
                    p_content_entity_ids?: string[]
                    p_content_types?: string[]
                    p_date_basis?: string
                    p_include_notes?: Json
                    p_include_user_library?: boolean
                    p_limit?: number
                    p_offset?: number
                    p_people_search_terms?: string[]
                    p_phrase_groups?: Json
                    p_query_embedding?: string
                    p_query_text?: string
                    p_query_text_match_mode?: string
                    p_ranking_config?: Json
                    p_relevance_threshold?: number
                    p_scope_expression?: Json
                    p_sort_by?: string
                    p_tag_ids?: string[]
                    p_tag_match_strategy?: string
                    p_time_end?: string
                    p_time_start?: string
                    p_user_id: string
                    p_view_ids?: string[]
                }
                Returns: {
                    fts_score: number
                    matched_source_content_id: string
                    matched_source_content_matches: Json
                    payload: Json
                    reference_relationships: Json
                    referenced_entity_payloads: Json
                    vector_score: number
                }[]
            }
            qdrant_rerank_candidates_v1_internal: {
                Args: {
                    p_anchor_embeddings?: Json
                    p_anchor_groups?: Json
                    p_content_entity_ids?: string[]
                    p_content_types?: string[]
                    p_date_basis?: string
                    p_include_notes?: Json
                    p_include_user_library?: boolean
                    p_limit?: number
                    p_offset?: number
                    p_people_search_terms?: string[]
                    p_phrase_groups?: Json
                    p_query_embedding?: string
                    p_query_text?: string
                    p_query_text_match_mode?: string
                    p_ranking_config?: Json
                    p_relevance_threshold?: number
                    p_scope_expression?: Json
                    p_sort_by?: string
                    p_tag_ids?: string[]
                    p_tag_match_strategy?: string
                    p_time_end?: string
                    p_time_start?: string
                    p_user_id: string
                    p_view_ids?: string[]
                }
                Returns: {
                    fts_score: number
                    matched_source_content_id: string
                    matched_source_content_matches: Json
                    payload: Json
                    reference_relationships: Json
                    referenced_entity_payloads: Json
                    vector_score: number
                }[]
            }
            qdrant_scope_matches_media: {
                Args: { p_intent: Json; p_metadata: Json; p_type: string }
                Returns: boolean
            }
            qdrant_scope_nonempty_text: {
                Args: { p_value: Json }
                Returns: string
            }
            qdrant_search_candidate_content_ids: {
                Args: { p_ranking_config: Json }
                Returns: string[]
            }
            qdrant_search_content_in_scope: {
                Args: { p_content_id: string }
                Returns: boolean
            }
            qdrant_search_content_scope_internal: {
                Args: {
                    p_anchor_embeddings?: Json
                    p_anchor_groups?: Json
                    p_content_entity_ids?: string[]
                    p_content_types?: string[]
                    p_date_basis?: string
                    p_include_notes?: Json
                    p_include_user_library?: boolean
                    p_limit?: number
                    p_offset?: number
                    p_people_search_terms?: string[]
                    p_phrase_groups?: Json
                    p_query_embedding?: string
                    p_query_text?: string
                    p_query_text_match_mode?: string
                    p_ranking_config?: Json
                    p_relevance_threshold?: number
                    p_scope_expression?: Json
                    p_sort_by?: string
                    p_tag_ids?: string[]
                    p_tag_match_strategy?: string
                    p_time_end?: string
                    p_time_start?: string
                    p_user_id: string
                    p_view_ids?: string[]
                }
                Returns: Json
            }
            qdrant_search_content_scope_v1: {
                Args: { p_search_params: Json }
                Returns: Json
            }
            qdrant_search_content_user_ids: {
                Args: { p_content_id: string }
                Returns: string[]
            }
            qdrant_search_scope_v1: {
                Args: {
                    p_content_entity_ids?: string[]
                    p_scope_expression?: Json
                    p_user_id: string
                    p_view_ids?: string[]
                }
                Returns: Json
            }
            qdrant_search_sync_coverage: { Args: never; Returns: Json }
            qdrant_search_sync_status: { Args: never; Returns: Json }
            query_chat_thread_messages: {
                Args: {
                    p_agent_run_id?: string
                    p_end?: string
                    p_end_exclusive?: boolean
                    p_limit?: number
                    p_memory_only?: boolean
                    p_message_ids?: string[]
                    p_offset?: number
                    p_order_direction?: string
                    p_resource_id?: string
                    p_start?: string
                    p_start_exclusive?: boolean
                    p_thread_ids?: string[]
                    p_user_id?: string
                }
                Returns: Json
            }
            queue_unembedded_search_chunks: {
                Args: {
                    p_embedded_roles_by_type: Json
                    p_limit: number
                    p_skipped_roles: string[]
                }
                Returns: number
            }
            queue_unread_pdf_pages: { Args: never; Returns: number }
            raise_missing_search_chunk_passage: {
                Args: { p_search_chunk_id: string }
                Returns: string
            }
            rebind_qdrant_search_sync_target: {
                Args: {
                    p_expected_target: string
                    p_new_target: string
                    p_writers_stopped: boolean
                }
                Returns: undefined
            }
            record_content_processing_transcript_chunk: {
                Args: {
                    p_chunk_index: number
                    p_end_ms: number
                    p_media_key: string
                    p_request_id: string
                    p_segments: Json
                    p_start_ms: number
                }
                Returns: undefined
            }
            record_search_performance_events: {
                Args: { p_events: Json }
                Returns: undefined
            }
            recover_qdrant_search_sync: {
                Args: { p_claim_id: string; p_writers_stopped: boolean }
                Returns: boolean
            }
            refresh_search_performance_global_snapshot: {
                Args: { p_window_days?: number }
                Returns: Json
            }
            refresh_user_named_entities_for_content: {
                Args: {
                    p_content_entity_id: string
                    p_named_entity_ids?: string[]
                }
                Returns: undefined
            }
            register_codex_handoff_task: {
                Args: {
                    p_destination_id: string
                    p_handoff_id: string
                    p_thread_id: string
                }
                Returns: {
                    created_at: string
                    description_markdown: string
                    destination_id: string | null
                    execution_agent_id: string
                    external_task_id: string | null
                    external_task_provider: string | null
                    external_task_registered_at: string | null
                    external_task_url: string | null
                    extraction_error: string | null
                    extraction_metadata: Json
                    extraction_status: string
                    id: string
                    last_webhook_attempt_at: string | null
                    last_webhook_error: string | null
                    preparation_attempt_count: number
                    preparation_job_status: string
                    preparation_last_error: string | null
                    preparation_lease_expires_at: string | null
                    processed_at: string | null
                    processing_error: string | null
                    processing_metadata: Json
                    processing_started_at: string | null
                    processing_target: string | null
                    processing_type: string | null
                    ready_at: string | null
                    reference_content_entity_ids: string[]
                    requested_destination_text: string | null
                    status: string
                    target_app_id: string | null
                    task_mode: string
                    thread: Json
                    timing_text: string | null
                    title: string
                    updated_at: string
                    user_id: string
                }
                SetofOptions: {
                    from: '*'
                    to: 'handoffs'
                    isOneToOne: true
                    isSetofReturn: false
                }
            }
            release_ai_runtime_connection_auth_lease: {
                Args: {
                    p_connection_id: string
                    p_lease_token: string
                    p_user_id: string
                }
                Returns: undefined
            }
            release_ai_runtime_subscription_refresh: {
                Args: {
                    p_claim_token: string
                    p_connection_id: string
                    p_user_id: string
                }
                Returns: undefined
            }
            release_handoff_processing: {
                Args: {
                    p_error_message: string
                    p_handoff_id: string
                    p_processing_target: string
                    p_response_metadata?: Json
                }
                Returns: {
                    created_at: string
                    description_markdown: string
                    destination_id: string | null
                    execution_agent_id: string
                    external_task_id: string | null
                    external_task_provider: string | null
                    external_task_registered_at: string | null
                    external_task_url: string | null
                    extraction_error: string | null
                    extraction_metadata: Json
                    extraction_status: string
                    id: string
                    last_webhook_attempt_at: string | null
                    last_webhook_error: string | null
                    preparation_attempt_count: number
                    preparation_job_status: string
                    preparation_last_error: string | null
                    preparation_lease_expires_at: string | null
                    processed_at: string | null
                    processing_error: string | null
                    processing_metadata: Json
                    processing_started_at: string | null
                    processing_target: string | null
                    processing_type: string | null
                    ready_at: string | null
                    reference_content_entity_ids: string[]
                    requested_destination_text: string | null
                    status: string
                    target_app_id: string | null
                    task_mode: string
                    thread: Json
                    timing_text: string | null
                    title: string
                    updated_at: string
                    user_id: string
                }
                SetofOptions: {
                    from: '*'
                    to: 'handoffs'
                    isOneToOne: true
                    isSetofReturn: false
                }
            }
            remove_openrouter_credential: {
                Args: { p_user_id: string }
                Returns: undefined
            }
            replace_user_prompt_templates: {
                Args: {
                    p_collection_id: string
                    p_now: string
                    p_rows: Json
                    p_user_id: string
                }
                Returns: undefined
            }
            request_qdrant_search_backfill: { Args: never; Returns: number }
            requeue_content_body_object_deletions: {
                Args: { p_paths: string[] }
                Returns: undefined
            }
            requeue_qdrant_search_sync_since: {
                Args: { p_since: string }
                Returns: number
            }
            require_ai_runtime_connection_reauthentication: {
                Args: {
                    p_connection_id: string
                    p_lease_token: string
                    p_user_id: string
                }
                Returns: undefined
            }
            resolve_ai_runtime_conversation_restart: {
                Args: {
                    p_connection_id: string
                    p_expected_revision?: number
                    p_memex_thread_id: string
                    p_restart_message_id: string
                    p_user_id: string
                }
                Returns: Json
            }
            restart_ai_runtime_conversation: {
                Args: {
                    p_connection_id: string
                    p_expected_session_id?: string
                    p_request: Json
                    p_user_id: string
                }
                Returns: Json
            }
            restart_ai_runtime_session: {
                Args: {
                    p_adapter_version: string
                    p_capability_snapshot: Json
                    p_connection_id: string
                    p_memex_thread_id: string
                    p_restart_from_execution_id?: string
                    p_runtime_version: string
                    p_state_mode: string
                    p_task_kind: string
                    p_user_id: string
                }
                Returns: string
            }
            retry_handoff_preparation: {
                Args: { p_handoff_id: string }
                Returns: undefined
            }
            rotate_mcp_oauth_refresh_token: {
                Args: {
                    p_access_token_expires_at: string
                    p_access_token_hash: string
                    p_client_id: string
                    p_current_token_hash: string
                    p_refresh_token_expires_at: string
                    p_refresh_token_hash: string
                    p_resource: string
                }
                Returns: string
            }
            save_ai_runtime_connection_credential: {
                Args: {
                    p_ciphertext: string
                    p_connection_id: string
                    p_iv: string
                    p_lease_token: string
                    p_user_id: string
                }
                Returns: undefined
            }
            save_annotation_with_relationships: {
                Args: {
                    p_annotation_id: string
                    p_annotation_metadata: Json
                    p_is_update?: boolean
                    p_new_selectors?: Json
                    p_relationships?: Json
                    p_tag_ids?: string[]
                    p_user_id: string
                }
                Returns: undefined
            }
            save_openrouter_credential: {
                Args: {
                    p_billing_ciphertext: string
                    p_billing_iv: string
                    p_capabilities: Json
                    p_key_hint: string
                    p_runtime_ciphertext: string
                    p_runtime_hint: string
                    p_runtime_iv: string
                    p_user_id: string
                }
                Returns: {
                    auth_mode: string
                    capabilities: NonNullable<Json>
                    created_at: string
                    credential_ciphertext: string
                    credential_hint: string | null
                    credential_iv: string
                    display_name: string | null
                    expires_at: string | null
                    id: string
                    last_error: Json | null
                    provider: string
                    provider_account_id: string | null
                    runtime_metadata: NonNullable<Json>
                    status: string
                    updated_at: string
                    user_id: string
                    validated_at: string | null
                }
                SetofOptions: {
                    from: '*'
                    to: 'ai_runtime_connections'
                    isOneToOne: true
                    isSetofReturn: false
                }
            }
            search_chat_thread_history: {
                Args: {
                    current_content_entity_id?: string
                    query?: string
                    viewIds?: string[]
                }
                Returns: {
                    payload: Json
                }[]
            }
            search_chunk_anchored_text: {
                Args: { p_search_chunk_id: string }
                Returns: string
            }
            search_chunk_context_text: {
                Args: {
                    p_anchor_text: string
                    p_chunk_metadata: Json
                    p_chunk_type: string
                    p_text: string
                }
                Returns: string
            }
            search_chunk_selector_anchor_text: {
                Args: { p_selector_metadata: Json }
                Returns: string
            }
            search_library_lexical_scope_v1: {
                Args: {
                    p_content_types?: string[]
                    p_date_basis?: string
                    p_scope_expression?: Json
                    p_time_end?: string
                    p_time_start?: string
                    p_user_id: string
                }
                Returns: {
                    content_ids: string[]
                }[]
            }
            search_named_entity_filter_options: {
                Args: {
                    p_cursor_association_count?: number
                    p_cursor_named_entity_id?: string
                    p_limit?: number
                    p_named_entity_ids?: string[]
                    p_query?: string
                    p_user_id: string
                }
                Returns: {
                    association_count: number
                    description: string
                    id: string
                    kind: string
                    name: string
                    normalized_name: string
                }[]
            }
            search_named_entity_query_candidates: {
                Args: { p_mentions: Json; p_search_params: Json }
                Returns: {
                    canonical_name: string
                    context: string
                    kind: string
                    match_method: string
                    matched_alias: string
                    mention_key: string
                    named_entity_id: string
                    similarity: number
                }[]
            }
            search_performance_distribution: {
                Args: { p_durations_ms: number[] }
                Returns: Json
            }
            search_performance_histogram_bucket: {
                Args: { p_duration_ms: number }
                Returns: number
            }
            search_performance_json_choice: {
                Args: { p_allowed: string[]; p_label: string; p_value: Json }
                Returns: string
            }
            search_performance_json_integer: {
                Args: {
                    p_label: string
                    p_max: number
                    p_nullable: boolean
                    p_value: Json
                    p_whole: boolean
                }
                Returns: number
            }
            search_performance_qualifying_ms: {
                Args: {
                    p_duration_ms: number
                    p_outcome: string
                    p_page_was_hidden: boolean
                }
                Returns: number
            }
            search_performance_speed_trends: {
                Args: { p_as_of: string; p_user_id: string }
                Returns: Json
            }
            search_query_history_counts: {
                Args: { p_from: string; p_to: string; p_user_id: string }
                Returns: Json
            }
            search_query_history_runs: {
                Args: { p_from?: string; p_to?: string; p_user_id?: string }
                Returns: {
                    first_event_id: string
                    last_activity_at: string
                    mode: string
                    query: string
                    row_count: number
                    search_request_id: string
                    search_result_count: number
                    searched_at: string
                    user_id: string
                }[]
            }
            search_user_tags: {
                Args: {
                    p_include_hidden?: boolean
                    p_limit?: number
                    p_offset?: number
                    p_query?: string
                }
                Returns: Json
            }
            search_user_web_domains: {
                Args: {
                    p_limit?: number
                    p_offset?: number
                    p_query?: string
                    p_user_id: string
                }
                Returns: {
                    domain: string
                }[]
            }
            seed_migration_processing_requests: {
                Args: { p_requests: Json; p_worker_id?: string }
                Returns: undefined
            }
            seed_pdf_ingestion_page_jobs: {
                Args: {
                    p_completed_pages?: number
                    p_default_max_attempts?: number
                    p_ingestion_job_id: string
                    p_total_pages: number
                }
                Returns: undefined
            }
            select_local_realtime_handoff_delivery: {
                Args: { p_destination_id: string }
                Returns: {
                    created_at: string
                    enabled: boolean
                    id: string
                    label: string
                    metadata: Json
                    system_type: string
                    updated_at: string
                    user_id: string
                    webhook_secret_hash: string | null
                    webhook_url: string | null
                }
                SetofOptions: {
                    from: '*'
                    to: 'handoff_destinations'
                    isOneToOne: true
                    isSetofReturn: false
                }
            }
            set_annotation_private: {
                Args: { p_annotation_id: string; p_is_private: boolean }
                Returns: undefined
            }
            set_handoff_approval: {
                Args: { p_approved: boolean; p_handoff_id: string }
                Returns: {
                    created_at: string
                    description_markdown: string
                    destination_id: string | null
                    execution_agent_id: string
                    external_task_id: string | null
                    external_task_provider: string | null
                    external_task_registered_at: string | null
                    external_task_url: string | null
                    extraction_error: string | null
                    extraction_metadata: Json
                    extraction_status: string
                    id: string
                    last_webhook_attempt_at: string | null
                    last_webhook_error: string | null
                    preparation_attempt_count: number
                    preparation_job_status: string
                    preparation_last_error: string | null
                    preparation_lease_expires_at: string | null
                    processed_at: string | null
                    processing_error: string | null
                    processing_metadata: Json
                    processing_started_at: string | null
                    processing_target: string | null
                    processing_type: string | null
                    ready_at: string | null
                    reference_content_entity_ids: string[]
                    requested_destination_text: string | null
                    status: string
                    target_app_id: string | null
                    task_mode: string
                    thread: Json
                    timing_text: string | null
                    title: string
                    updated_at: string
                    user_id: string
                }
                SetofOptions: {
                    from: '*'
                    to: 'handoffs'
                    isOneToOne: true
                    isSetofReturn: false
                }
            }
            set_handoffs_approval: {
                Args: { p_approved: boolean; p_handoff_ids: string[] }
                Returns: {
                    created_at: string
                    description_markdown: string
                    destination_id: string | null
                    execution_agent_id: string
                    external_task_id: string | null
                    external_task_provider: string | null
                    external_task_registered_at: string | null
                    external_task_url: string | null
                    extraction_error: string | null
                    extraction_metadata: Json
                    extraction_status: string
                    id: string
                    last_webhook_attempt_at: string | null
                    last_webhook_error: string | null
                    preparation_attempt_count: number
                    preparation_job_status: string
                    preparation_last_error: string | null
                    preparation_lease_expires_at: string | null
                    processed_at: string | null
                    processing_error: string | null
                    processing_metadata: Json
                    processing_started_at: string | null
                    processing_target: string | null
                    processing_type: string | null
                    ready_at: string | null
                    reference_content_entity_ids: string[]
                    requested_destination_text: string | null
                    status: string
                    target_app_id: string | null
                    task_mode: string
                    thread: Json
                    timing_text: string | null
                    title: string
                    updated_at: string
                    user_id: string
                }[]
                SetofOptions: {
                    from: '*'
                    to: 'handoffs'
                    isOneToOne: false
                    isSetofReturn: true
                }
            }
            set_view_public: {
                Args: { p_is_public: boolean; p_view_id: string }
                Returns: boolean
            }
            skip_search_chunk_embeddings: {
                Args: { p_chunk_ids: string[]; p_reason: string }
                Returns: undefined
            }
            start_ai_runtime_execution_attempt: {
                Args: {
                    p_connection_id: string
                    p_execution_id: string
                    p_expected_generation: number
                    p_lease_token: string
                    p_session_id: string
                    p_user_id: string
                }
                Returns: {
                    auth_mode: string
                    capabilities: NonNullable<Json>
                    created_at: string
                    credential_ciphertext: string
                    credential_hint: string | null
                    credential_iv: string
                    display_name: string | null
                    expires_at: string | null
                    id: string
                    last_error: Json | null
                    provider: string
                    provider_account_id: string | null
                    runtime_metadata: NonNullable<Json>
                    status: string
                    updated_at: string
                    user_id: string
                    validated_at: string | null
                }
                SetofOptions: {
                    from: '*'
                    to: 'ai_runtime_connections'
                    isOneToOne: true
                    isSetofReturn: false
                }
            }
            start_content_processing_transcription: {
                Args: { p_media_key: string; p_request_id: string }
                Returns: undefined
            }
            start_handoff_processing: {
                Args: {
                    p_handoff_id: string
                    p_processing_target?: string
                    p_processing_type: string
                }
                Returns: {
                    created_at: string
                    description_markdown: string
                    destination_id: string | null
                    execution_agent_id: string
                    external_task_id: string | null
                    external_task_provider: string | null
                    external_task_registered_at: string | null
                    external_task_url: string | null
                    extraction_error: string | null
                    extraction_metadata: Json
                    extraction_status: string
                    id: string
                    last_webhook_attempt_at: string | null
                    last_webhook_error: string | null
                    preparation_attempt_count: number
                    preparation_job_status: string
                    preparation_last_error: string | null
                    preparation_lease_expires_at: string | null
                    processed_at: string | null
                    processing_error: string | null
                    processing_metadata: Json
                    processing_started_at: string | null
                    processing_target: string | null
                    processing_type: string | null
                    ready_at: string | null
                    reference_content_entity_ids: string[]
                    requested_destination_text: string | null
                    status: string
                    target_app_id: string | null
                    task_mode: string
                    thread: Json
                    timing_text: string | null
                    title: string
                    updated_at: string
                    user_id: string
                }
                SetofOptions: {
                    from: '*'
                    to: 'handoffs'
                    isOneToOne: true
                    isSetofReturn: false
                }
            }
            start_user_data_migration_run: {
                Args: {
                    p_destination_user_id: string
                    p_legacy_firebase_uid: string
                }
                Returns: {
                    outcome: string
                    run_id: string
                }[]
            }
            store_search_chunk_embedding: {
                Args: {
                    p_chunk_id: string
                    p_model_version: string
                    p_source_text: string
                }
                Returns: boolean
            }
            summarize_pdf_ingestion_page_jobs: {
                Args: { p_ingestion_job_id: string }
                Returns: {
                    completed_count: number
                    failed_count: number
                    first_failed_error: string
                    pending_count: number
                    running_count: number
                    total_count: number
                }[]
            }
            sync_pdf_ingestion_page_jobs_from_pages: {
                Args: { p_ingestion_job_id: string }
                Returns: undefined
            }
            sync_user_named_entities_for_content: {
                Args: { p_content_entity_id: string; p_user_id: string }
                Returns: undefined
            }
            sync_view_ai_filter_artifacts: {
                Args: {
                    p_ai_filters: Json
                    p_editor_scope: Json
                    p_user_id: string
                    p_view_id: string
                }
                Returns: undefined
            }
            touch_handoff_destination_realtime_connection: {
                Args: { p_destination_id: string }
                Returns: string
            }
            touch_x_sync_activity: {
                Args: { p_memex_use?: boolean; p_user_id: string }
                Returns: undefined
            }
            unembedded_search_chunks: {
                Args: {
                    p_embedded_roles_by_type: Json
                    p_skipped_roles: string[]
                }
                Returns: {
                    chunk_id: string
                    content_entity_id: string
                }[]
            }
            unread_pdf_page_jobs: {
                Args: never
                Returns: {
                    content_entity_id: string
                    ingestion_job_id: string
                    page_job_id: string
                }[]
            }
            update_ai_runtime_subscription_auth: {
                Args: {
                    p_action: string
                    p_ciphertext?: string
                    p_connection_id: string
                    p_expected_version?: number
                    p_iv?: string
                    p_lease_token: string
                    p_user_id: string
                    p_work_id?: string
                }
                Returns: number
            }
            update_content_entity_metadata_preserving_import_progress: {
                Args: { p_content_entity_id: string; p_metadata: Json }
                Returns: undefined
            }
            update_content_processing_transcription_progress: {
                Args: {
                    p_media_duration_ms?: number
                    p_media_key: string
                    p_request_id: string
                    p_stage: string
                    p_total_chunks?: number
                }
                Returns: undefined
            }
            update_handoff: {
                Args: {
                    p_clear_destination?: boolean
                    p_clear_requested_destination_text?: boolean
                    p_clear_timing_text?: boolean
                    p_description_markdown?: string
                    p_destination_id?: string
                    p_handoff_id: string
                    p_reference_content_entity_ids?: string[]
                    p_requested_destination_text?: string
                    p_status?: string
                    p_timing_text?: string
                    p_title?: string
                }
                Returns: {
                    created_at: string
                    description_markdown: string
                    destination_id: string | null
                    execution_agent_id: string
                    external_task_id: string | null
                    external_task_provider: string | null
                    external_task_registered_at: string | null
                    external_task_url: string | null
                    extraction_error: string | null
                    extraction_metadata: Json
                    extraction_status: string
                    id: string
                    last_webhook_attempt_at: string | null
                    last_webhook_error: string | null
                    preparation_attempt_count: number
                    preparation_job_status: string
                    preparation_last_error: string | null
                    preparation_lease_expires_at: string | null
                    processed_at: string | null
                    processing_error: string | null
                    processing_metadata: Json
                    processing_started_at: string | null
                    processing_target: string | null
                    processing_type: string | null
                    ready_at: string | null
                    reference_content_entity_ids: string[]
                    requested_destination_text: string | null
                    status: string
                    target_app_id: string | null
                    task_mode: string
                    thread: Json
                    timing_text: string | null
                    title: string
                    updated_at: string
                    user_id: string
                }
                SetofOptions: {
                    from: '*'
                    to: 'handoffs'
                    isOneToOne: true
                    isSetofReturn: false
                }
            }
            update_handoff_destination: {
                Args: {
                    p_clear_webhook_url?: boolean
                    p_destination_id: string
                    p_enabled?: boolean
                    p_label?: string
                    p_metadata?: Json
                    p_system_type?: string
                    p_webhook_url?: string
                }
                Returns: {
                    created_at: string
                    enabled: boolean
                    id: string
                    label: string
                    metadata: Json
                    system_type: string
                    updated_at: string
                    user_id: string
                    webhook_secret_hash: string | null
                    webhook_url: string | null
                }
                SetofOptions: {
                    from: '*'
                    to: 'handoff_destinations'
                    isOneToOne: true
                    isSetofReturn: false
                }
            }
            update_handoff_preparation: {
                Args: {
                    p_assessment?: Json
                    p_error?: string
                    p_final_text?: string
                    p_handoff_id: string
                    p_status: string
                    p_user_id?: string
                    p_verification?: Json
                }
                Returns: Json
            }
            update_view_with_ai: {
                Args: {
                    p_ai_filters?: Json
                    p_description?: string
                    p_editor_scope?: Json
                    p_expected_revision?: number
                    p_favicon?: string
                    p_title?: string
                    p_user_id: string
                    p_view_id: string
                }
                Returns: number
            }
            validate_handoff_webhook_url: {
                Args: { p_webhook_url: string }
                Returns: string
            }
            view_expression_ai_filter_ids: {
                Args: { p_expression: Json }
                Returns: string[]
            }
            view_scope_references_tag: {
                Args: { p_scope: Json; p_tag_id: string }
                Returns: boolean
            }
            write_missing_search_chunk_embedding: {
                Args: {
                    p_content_entity_id: string
                    p_embedding: string
                    p_model_version: string
                    p_search_chunk_id: string
                    p_source_text?: string
                    p_updated_at: string
                }
                Returns: boolean
            }
        }
        Enums: {
            content_embedding_type:
                | 'main'
                | 'reference'
                | 'chunk'
                | 'title'
                | 'person'
                | 'company'
                | 'brand'
                | 'location'
                | 'summary'
                | 'video_transcript'
            content_entity_relationship_type:
                | 'reference'
                | 'reply'
                | 'chunks'
                | 'selector'
                | 'feedEntry'
            content_entity_type:
                | 'web'
                | 'pdf'
                | 'youtube'
                | 'twitter'
                | 'instagram'
                | 'tiktok'
                | 'facebook'
                | 'linkedin'
                | 'pinterest'
                | 'reddit'
                | 'snapchat'
                | 'chatgpt'
                | 'claude'
                | 'annotation'
                | 'image'
                | 'transcribedMedia'
                | 'selector'
                | 'chatThread'
                | 'twitterProfile'
                | 'subreddit'
                | 'youtubeChannel'
                | 'book'
                | 'audiobook'
                | 'rssFeed'
                | 'audioRecording'
                | 'linkedinProfile'
                | 'youtubeShorts'
                | 'substack'
                | 'instagramProfile'
                | 'substackPublication'
                | 'linkedinCompany'
                | 'rumble'
                | 'rumbleChannel'
            shared_resource_access_mode:
                | 'granted'
                | 'public_link'
                | 'public_link_contribute'
                | 'public'
            shared_resource_grant_role: 'viewer' | 'writer'
            shared_resource_type: 'search_scope' | 'library_entry' | 'view'
            user_query_event_type: 'search-ai' | 'search-fts' | 'chat-ai'
        }
        CompositeTypes: {
            [_ in never]: never
        }
    }
    storage: {
        Tables: {
            buckets: {
                Row: {
                    allowed_mime_types: string[] | null
                    avif_autodetection: boolean | null
                    created_at: string | null
                    file_size_limit: number | null
                    id: string
                    lifecycle_configuration: Json | null
                    lifecycle_configuration_generation: string | null
                    name: string
                    owner: string | null
                    owner_id: string | null
                    public: boolean | null
                    type: Database['storage']['Enums']['buckettype']
                    updated_at: string | null
                    versioning_status: string
                }
                Insert: {
                    allowed_mime_types?: string[] | null
                    avif_autodetection?: boolean | null
                    created_at?: string | null
                    file_size_limit?: number | null
                    id: string
                    lifecycle_configuration?: Json | null
                    lifecycle_configuration_generation?: string | null
                    name: string
                    owner?: string | null
                    owner_id?: string | null
                    public?: boolean | null
                    type?: Database['storage']['Enums']['buckettype']
                    updated_at?: string | null
                    versioning_status?: string
                }
                Update: {
                    allowed_mime_types?: string[] | null
                    avif_autodetection?: boolean | null
                    created_at?: string | null
                    file_size_limit?: number | null
                    id?: string
                    lifecycle_configuration?: Json | null
                    lifecycle_configuration_generation?: string | null
                    name?: string
                    owner?: string | null
                    owner_id?: string | null
                    public?: boolean | null
                    type?: Database['storage']['Enums']['buckettype']
                    updated_at?: string | null
                    versioning_status?: string
                }
                Relationships: []
            }
            buckets_analytics: {
                Row: {
                    created_at: string
                    deleted_at: string | null
                    format: string
                    id: string
                    name: string
                    type: Database['storage']['Enums']['buckettype']
                    updated_at: string
                }
                Insert: {
                    created_at?: string
                    deleted_at?: string | null
                    format?: string
                    id?: string
                    name: string
                    type?: Database['storage']['Enums']['buckettype']
                    updated_at?: string
                }
                Update: {
                    created_at?: string
                    deleted_at?: string | null
                    format?: string
                    id?: string
                    name?: string
                    type?: Database['storage']['Enums']['buckettype']
                    updated_at?: string
                }
                Relationships: []
            }
            buckets_vectors: {
                Row: {
                    created_at: string
                    id: string
                    type: Database['storage']['Enums']['buckettype']
                    updated_at: string
                }
                Insert: {
                    created_at?: string
                    id: string
                    type?: Database['storage']['Enums']['buckettype']
                    updated_at?: string
                }
                Update: {
                    created_at?: string
                    id?: string
                    type?: Database['storage']['Enums']['buckettype']
                    updated_at?: string
                }
                Relationships: []
            }
            iceberg_namespaces: {
                Row: {
                    bucket_name: string
                    catalog_id: string
                    created_at: string
                    id: string
                    metadata: Json
                    name: string
                    updated_at: string
                }
                Insert: {
                    bucket_name: string
                    catalog_id: string
                    created_at?: string
                    id?: string
                    metadata?: Json
                    name: string
                    updated_at?: string
                }
                Update: {
                    bucket_name?: string
                    catalog_id?: string
                    created_at?: string
                    id?: string
                    metadata?: Json
                    name?: string
                    updated_at?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'iceberg_namespaces_catalog_id_fkey'
                        columns: ['catalog_id']
                        isOneToOne: false
                        referencedRelation: 'buckets_analytics'
                        referencedColumns: ['id']
                    },
                ]
            }
            iceberg_tables: {
                Row: {
                    bucket_name: string
                    catalog_id: string
                    created_at: string
                    id: string
                    location: string
                    name: string
                    namespace_id: string
                    remote_table_id: string | null
                    shard_id: string | null
                    shard_key: string | null
                    updated_at: string
                }
                Insert: {
                    bucket_name: string
                    catalog_id: string
                    created_at?: string
                    id?: string
                    location: string
                    name: string
                    namespace_id: string
                    remote_table_id?: string | null
                    shard_id?: string | null
                    shard_key?: string | null
                    updated_at?: string
                }
                Update: {
                    bucket_name?: string
                    catalog_id?: string
                    created_at?: string
                    id?: string
                    location?: string
                    name?: string
                    namespace_id?: string
                    remote_table_id?: string | null
                    shard_id?: string | null
                    shard_key?: string | null
                    updated_at?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'iceberg_tables_catalog_id_fkey'
                        columns: ['catalog_id']
                        isOneToOne: false
                        referencedRelation: 'buckets_analytics'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 'iceberg_tables_namespace_id_fkey'
                        columns: ['namespace_id']
                        isOneToOne: false
                        referencedRelation: 'iceberg_namespaces'
                        referencedColumns: ['id']
                    },
                ]
            }
            migrations: {
                Row: {
                    executed_at: string | null
                    hash: string
                    id: number
                    name: string
                }
                Insert: {
                    executed_at?: string | null
                    hash: string
                    id: number
                    name: string
                }
                Update: {
                    executed_at?: string | null
                    hash?: string
                    id?: number
                    name?: string
                }
                Relationships: []
            }
            objects: {
                Row: {
                    archived_at: string | null
                    bucket_id: string | null
                    created_at: string | null
                    id: string
                    is_delete_marker: boolean
                    is_versioned: boolean
                    last_accessed_at: string | null
                    metadata: Json | null
                    name: string | null
                    owner: string | null
                    owner_id: string | null
                    path_tokens: string[] | null
                    updated_at: string | null
                    user_metadata: Json | null
                    version: string | null
                }
                Insert: {
                    archived_at?: string | null
                    bucket_id?: string | null
                    created_at?: string | null
                    id?: string
                    is_delete_marker?: boolean
                    is_versioned?: boolean
                    last_accessed_at?: string | null
                    metadata?: Json | null
                    name?: string | null
                    owner?: string | null
                    owner_id?: string | null
                    path_tokens?: string[] | null
                    updated_at?: string | null
                    user_metadata?: Json | null
                    version?: string | null
                }
                Update: {
                    archived_at?: string | null
                    bucket_id?: string | null
                    created_at?: string | null
                    id?: string
                    is_delete_marker?: boolean
                    is_versioned?: boolean
                    last_accessed_at?: string | null
                    metadata?: Json | null
                    name?: string | null
                    owner?: string | null
                    owner_id?: string | null
                    path_tokens?: string[] | null
                    updated_at?: string | null
                    user_metadata?: Json | null
                    version?: string | null
                }
                Relationships: [
                    {
                        foreignKeyName: 'objects_bucketId_fkey'
                        columns: ['bucket_id']
                        isOneToOne: false
                        referencedRelation: 'buckets'
                        referencedColumns: ['id']
                    },
                ]
            }
            s3_multipart_uploads: {
                Row: {
                    bucket_id: string
                    created_at: string
                    id: string
                    in_progress_size: number
                    key: string
                    metadata: Json | null
                    owner_id: string | null
                    upload_signature: string
                    user_metadata: Json | null
                    version: string
                }
                Insert: {
                    bucket_id: string
                    created_at?: string
                    id: string
                    in_progress_size?: number
                    key: string
                    metadata?: Json | null
                    owner_id?: string | null
                    upload_signature: string
                    user_metadata?: Json | null
                    version: string
                }
                Update: {
                    bucket_id?: string
                    created_at?: string
                    id?: string
                    in_progress_size?: number
                    key?: string
                    metadata?: Json | null
                    owner_id?: string | null
                    upload_signature?: string
                    user_metadata?: Json | null
                    version?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 's3_multipart_uploads_bucket_id_fkey'
                        columns: ['bucket_id']
                        isOneToOne: false
                        referencedRelation: 'buckets'
                        referencedColumns: ['id']
                    },
                ]
            }
            s3_multipart_uploads_parts: {
                Row: {
                    bucket_id: string
                    created_at: string
                    etag: string
                    id: string
                    key: string
                    owner_id: string | null
                    part_number: number
                    size: number
                    upload_id: string
                    version: string
                }
                Insert: {
                    bucket_id: string
                    created_at?: string
                    etag: string
                    id?: string
                    key: string
                    owner_id?: string | null
                    part_number: number
                    size?: number
                    upload_id: string
                    version: string
                }
                Update: {
                    bucket_id?: string
                    created_at?: string
                    etag?: string
                    id?: string
                    key?: string
                    owner_id?: string | null
                    part_number?: number
                    size?: number
                    upload_id?: string
                    version?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 's3_multipart_uploads_parts_bucket_id_fkey'
                        columns: ['bucket_id']
                        isOneToOne: false
                        referencedRelation: 'buckets'
                        referencedColumns: ['id']
                    },
                    {
                        foreignKeyName: 's3_multipart_uploads_parts_upload_id_fkey'
                        columns: ['upload_id']
                        isOneToOne: false
                        referencedRelation: 's3_multipart_uploads'
                        referencedColumns: ['id']
                    },
                ]
            }
            vector_indexes: {
                Row: {
                    bucket_id: string
                    created_at: string
                    data_type: string
                    dimension: number
                    distance_metric: string
                    id: string
                    metadata_configuration: Json | null
                    name: string
                    updated_at: string
                }
                Insert: {
                    bucket_id: string
                    created_at?: string
                    data_type: string
                    dimension: number
                    distance_metric: string
                    id?: string
                    metadata_configuration?: Json | null
                    name: string
                    updated_at?: string
                }
                Update: {
                    bucket_id?: string
                    created_at?: string
                    data_type?: string
                    dimension?: number
                    distance_metric?: string
                    id?: string
                    metadata_configuration?: Json | null
                    name?: string
                    updated_at?: string
                }
                Relationships: [
                    {
                        foreignKeyName: 'vector_indexes_bucket_id_fkey'
                        columns: ['bucket_id']
                        isOneToOne: false
                        referencedRelation: 'buckets_vectors'
                        referencedColumns: ['id']
                    },
                ]
            }
        }
        Views: {
            [_ in never]: never
        }
        Functions: {
            allow_any_operation: {
                Args: { expected_operations: string[] }
                Returns: boolean
            }
            allow_only_operation: {
                Args: { expected_operation: string }
                Returns: boolean
            }
            can_insert_object: {
                Args: {
                    bucketid: string
                    metadata: Json
                    name: string
                    owner: string
                }
                Returns: undefined
            }
            extension: { Args: { name: string }; Returns: string }
            filename: { Args: { name: string }; Returns: string }
            foldername: { Args: { name: string }; Returns: string[] }
            get_common_prefix: {
                Args: { p_delimiter: string; p_key: string; p_prefix: string }
                Returns: string
            }
            get_size_by_bucket: {
                Args: { delete_markers?: string; noncurrent_versions?: string }
                Returns: {
                    bucket_id: string
                    size: number
                }[]
            }
            list_multipart_uploads_with_delimiter: {
                Args: {
                    bucket_id: string
                    delimiter_param: string
                    max_keys?: number
                    next_key_token?: string
                    next_upload_token?: string
                    prefix_param: string
                    raw_prefix_param?: string
                }
                Returns: {
                    created_at: string
                    id: string
                    key: string
                }[]
            }
            list_objects_with_delimiter: {
                Args: {
                    _bucket_id: string
                    delete_markers?: string
                    delimiter_param: string
                    max_keys?: number
                    next_token?: string
                    next_token_archived_at?: string
                    next_token_version?: string
                    noncurrent_versions?: string
                    prefix_param: string
                    sort_order?: string
                    start_after?: string
                }
                Returns: {
                    archived_at: string
                    created_at: string
                    id: string
                    is_delete_marker: boolean
                    is_versioned: boolean
                    last_accessed_at: string
                    metadata: Json
                    name: string
                    updated_at: string
                    version: string
                }[]
            }
            operation: { Args: never; Returns: string }
            search: {
                Args: {
                    bucketname: string
                    delete_markers?: string
                    levels?: number
                    limits?: number
                    noncurrent_versions?: string
                    offsets?: number
                    prefix: string
                    search?: string
                    sortcolumn?: string
                    sortorder?: string
                }
                Returns: {
                    archived_at: string
                    created_at: string
                    id: string
                    is_delete_marker: boolean
                    is_versioned: boolean
                    last_accessed_at: string
                    metadata: Json
                    name: string
                    updated_at: string
                    version: string
                }[]
            }
            search_by_timestamp: {
                Args: {
                    delete_markers?: string
                    noncurrent_versions?: string
                    p_bucket_id: string
                    p_level: number
                    p_limit: number
                    p_prefix: string
                    p_sort_column: string
                    p_sort_column_after: string
                    p_sort_order: string
                    p_start_after: string
                    p_start_after_version?: string
                }
                Returns: {
                    archived_at: string
                    created_at: string
                    id: string
                    is_delete_marker: boolean
                    is_versioned: boolean
                    key: string
                    last_accessed_at: string
                    metadata: Json
                    name: string
                    updated_at: string
                    version: string
                }[]
            }
            search_v2: {
                Args: {
                    bucket_name: string
                    delete_markers?: string
                    levels?: number
                    limits?: number
                    noncurrent_versions?: string
                    prefix: string
                    sort_column?: string
                    sort_column_after?: string
                    sort_order?: string
                    start_after?: string
                    start_after_archived_at?: string
                    start_after_is_continuation?: boolean
                    start_after_version?: string
                }
                Returns: {
                    archived_at: string
                    created_at: string
                    id: string
                    is_delete_marker: boolean
                    is_versioned: boolean
                    key: string
                    last_accessed_at: string
                    metadata: Json
                    name: string
                    updated_at: string
                    version: string
                }[]
            }
        }
        Enums: {
            buckettype: 'STANDARD' | 'ANALYTICS' | 'VECTOR'
        }
        CompositeTypes: {
            [_ in never]: never
        }
    }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, 'public'>]

export type Tables<
    DefaultSchemaTableNameOrOptions extends
        | keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
        | { schema: keyof DatabaseWithoutInternals },
    TableName extends DefaultSchemaTableNameOrOptions extends {
        schema: keyof DatabaseWithoutInternals
    }
        ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
              DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])
        : never = never,
> = DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
}
    ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
          DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])[TableName] extends {
          Row: infer R
      }
        ? R
        : never
    : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema['Tables'] &
            DefaultSchema['Views'])
      ? (DefaultSchema['Tables'] &
            DefaultSchema['Views'])[DefaultSchemaTableNameOrOptions] extends {
            Row: infer R
        }
          ? R
          : never
      : never

export type TablesInsert<
    DefaultSchemaTableNameOrOptions extends
        | keyof DefaultSchema['Tables']
        | { schema: keyof DatabaseWithoutInternals },
    TableName extends DefaultSchemaTableNameOrOptions extends {
        schema: keyof DatabaseWithoutInternals
    }
        ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
        : never = never,
> = DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
}
    ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
          Insert: infer I
      }
        ? I
        : never
    : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
      ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
            Insert: infer I
        }
          ? I
          : never
      : never

export type TablesUpdate<
    DefaultSchemaTableNameOrOptions extends
        | keyof DefaultSchema['Tables']
        | { schema: keyof DatabaseWithoutInternals },
    TableName extends DefaultSchemaTableNameOrOptions extends {
        schema: keyof DatabaseWithoutInternals
    }
        ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
        : never = never,
> = DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
}
    ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
          Update: infer U
      }
        ? U
        : never
    : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
      ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
            Update: infer U
        }
          ? U
          : never
      : never

export type Enums<
    DefaultSchemaEnumNameOrOptions extends
        | keyof DefaultSchema['Enums']
        | { schema: keyof DatabaseWithoutInternals },
    EnumName extends DefaultSchemaEnumNameOrOptions extends {
        schema: keyof DatabaseWithoutInternals
    }
        ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums']
        : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
}
    ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums'][EnumName]
    : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema['Enums']
      ? DefaultSchema['Enums'][DefaultSchemaEnumNameOrOptions]
      : never

export type CompositeTypes<
    PublicCompositeTypeNameOrOptions extends
        | keyof DefaultSchema['CompositeTypes']
        | { schema: keyof DatabaseWithoutInternals },
    CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
        schema: keyof DatabaseWithoutInternals
    }
        ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes']
        : never = never,
> = PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
}
    ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes'][CompositeTypeName]
    : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema['CompositeTypes']
      ? DefaultSchema['CompositeTypes'][PublicCompositeTypeNameOrOptions]
      : never

export const Constants = {
    public: {
        Enums: {
            content_embedding_type: [
                'main',
                'reference',
                'chunk',
                'title',
                'person',
                'company',
                'brand',
                'location',
                'summary',
                'video_transcript',
            ],
            content_entity_relationship_type: [
                'reference',
                'reply',
                'chunks',
                'selector',
                'feedEntry',
            ],
            content_entity_type: [
                'web',
                'pdf',
                'youtube',
                'twitter',
                'instagram',
                'tiktok',
                'facebook',
                'linkedin',
                'pinterest',
                'reddit',
                'snapchat',
                'chatgpt',
                'claude',
                'annotation',
                'image',
                'transcribedMedia',
                'selector',
                'chatThread',
                'twitterProfile',
                'subreddit',
                'youtubeChannel',
                'book',
                'audiobook',
                'rssFeed',
                'audioRecording',
                'linkedinProfile',
                'youtubeShorts',
                'substack',
                'instagramProfile',
                'substackPublication',
                'linkedinCompany',
                'rumble',
                'rumbleChannel',
            ],
            shared_resource_access_mode: [
                'granted',
                'public_link',
                'public_link_contribute',
                'public',
            ],
            shared_resource_grant_role: ['viewer', 'writer'],
            shared_resource_type: ['search_scope', 'library_entry', 'view'],
            user_query_event_type: ['search-ai', 'search-fts', 'chat-ai'],
        },
    },
    storage: {
        Enums: {
            buckettype: ['STANDARD', 'ANALYTICS', 'VECTOR'],
        },
    },
} as const
