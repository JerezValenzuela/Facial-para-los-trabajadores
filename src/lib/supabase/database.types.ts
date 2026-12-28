// Generado desde el esquema de Supabase (proyecto coufusmhvjgskxcbjhya). No editar a mano.
export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      admin_users: {
        Row: {
          active: boolean
          created_at: string
          email: string
          full_name: string | null
          user_id: string
        }
        Insert: {
          active?: boolean
          created_at?: string
          email: string
          full_name?: string | null
          user_id: string
        }
        Update: {
          active?: boolean
          created_at?: string
          email?: string
          full_name?: string | null
          user_id?: string
        }
        Relationships: []
      }
      alerts: {
        Row: {
          branch_id: string | null
          channels: string[]
          created_at: string
          dedupe_key: string
          employee_id: string | null
          error: string | null
          id: string
          message: string
          payload: Json
          sent_at: string | null
          status: Database["public"]["Enums"]["alert_status"]
          type: Database["public"]["Enums"]["alert_type"]
          work_date: string | null
        }
        Insert: {
          branch_id?: string | null
          channels?: string[]
          created_at?: string
          dedupe_key: string
          employee_id?: string | null
          error?: string | null
          id?: string
          message: string
          payload?: Json
          sent_at?: string | null
          status?: Database["public"]["Enums"]["alert_status"]
          type: Database["public"]["Enums"]["alert_type"]
          work_date?: string | null
        }
        Update: {
          branch_id?: string | null
          channels?: string[]
          created_at?: string
          dedupe_key?: string
          employee_id?: string | null
          error?: string | null
          id?: string
          message?: string
          payload?: Json
          sent_at?: string | null
          status?: Database["public"]["Enums"]["alert_status"]
          type?: Database["public"]["Enums"]["alert_type"]
          work_date?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "alerts_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "alerts_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
        ]
      }
      annulled_days: {
        Row: {
          created_at: string
          created_by: string | null
          employee_id: string
          id: string
          kind: string
          reason: string | null
          work_date: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          employee_id: string
          id?: string
          kind?: string
          reason?: string | null
          work_date: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          employee_id?: string
          id?: string
          kind?: string
          reason?: string | null
          work_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "annulled_days_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
        ]
      }
      attendance_events: {
        Row: {
          identification_method: string | null
          identification_reason: string | null
          branch_id: string | null
          challenge_id: string | null
          created_at: string
          employee_id: string
          event_type: Database["public"]["Enums"]["attendance_event_type"]
          evidence_path: string | null
          id: string
          ip: unknown
          match_distance: number | null
          occurred_at: string
          scene_path: string | null
          user_agent: string | null
          work_date: string
        }
        Insert: {
          identification_method?: string | null
          identification_reason?: string | null
          branch_id?: string | null
          challenge_id?: string | null
          created_at?: string
          employee_id: string
          event_type: Database["public"]["Enums"]["attendance_event_type"]
          evidence_path?: string | null
          id?: string
          ip?: unknown
          match_distance?: number | null
          occurred_at?: string
          scene_path?: string | null
          user_agent?: string | null
          work_date: string
        }
        Update: {
          identification_method?: string | null
          identification_reason?: string | null
          branch_id?: string | null
          challenge_id?: string | null
          created_at?: string
          employee_id?: string
          event_type?: Database["public"]["Enums"]["attendance_event_type"]
          evidence_path?: string | null
          id?: string
          ip?: unknown
          match_distance?: number | null
          occurred_at?: string
          scene_path?: string | null
          user_agent?: string | null
          work_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "attendance_events_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_events_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_log: {
        Row: {
          action: string
          actor_id: string | null
          details: Json
          entity: string
          entity_id: string | null
          id: number
          occurred_at: string
        }
        Insert: {
          action: string
          actor_id?: string | null
          details?: Json
          entity: string
          entity_id?: string | null
          id?: never
          occurred_at?: string
        }
        Update: {
          action?: string
          actor_id?: string | null
          details?: Json
          entity?: string
          entity_id?: string | null
          id?: never
          occurred_at?: string
        }
        Relationships: []
      }
      branch_ips: {
        Row: {
          branch_id: string
          created_at: string
          created_by: string | null
          id: string
          ip_range: unknown
          label: string | null
        }
        Insert: {
          branch_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          ip_range: unknown
          label?: string | null
        }
        Update: {
          branch_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          ip_range?: unknown
          label?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "branch_ips_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
        ]
      }
      branches: {
        Row: {
          active: boolean
          address: string | null
          code: string
          created_at: string
          id: string
          latitude: number | null
          longitude: number | null
          name: string
          updated_at: string
        }
        Insert: {
          active?: boolean
          address?: string | null
          code: string
          created_at?: string
          id?: string
          latitude?: number | null
          longitude?: number | null
          name: string
          updated_at?: string
        }
        Update: {
          active?: boolean
          address?: string | null
          code?: string
          created_at?: string
          id?: string
          latitude?: number | null
          longitude?: number | null
          name?: string
          updated_at?: string
        }
        Relationships: []
      }
      employee_pins: {
        Row: {
          employee_id: string
          enabled: boolean
          pin_hash: string | null
          pin_set_at: string | null
          reset_at: string | null
          failed_attempts: number
          locked_until: string | null
          setup_hash: string | null
          setup_expires_at: string | null
          created_at: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          employee_id: string
          enabled?: boolean
          pin_hash?: string | null
          pin_set_at?: string | null
          reset_at?: string | null
          failed_attempts?: number
          locked_until?: string | null
          setup_hash?: string | null
          setup_expires_at?: string | null
          created_at?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          employee_id?: string
          enabled?: boolean
          pin_hash?: string | null
          pin_set_at?: string | null
          reset_at?: string | null
          failed_attempts?: number
          locked_until?: string | null
          setup_hash?: string | null
          setup_expires_at?: string | null
          created_at?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      face_similarity_authorizations: {
        Row: {
          id: string
          employee_a: string
          employee_b: string
          distance: number
          threshold: number
          authorized_by: string | null
          authorized_at: string
        }
        Insert: {
          id?: string
          employee_a: string
          employee_b: string
          distance: number
          threshold: number
          authorized_by?: string | null
          authorized_at?: string
        }
        Update: {
          id?: string
          employee_a?: string
          employee_b?: string
          distance?: number
          threshold?: number
          authorized_by?: string | null
          authorized_at?: string
        }
        Relationships: []
      }
      kiosk_pin_sessions: {
        Row: {
          id: string
          challenge_id: string
          branch_id: string | null
          ip: unknown
          user_agent: string | null
          candidate_ids: string[]
          candidate_distances: number[]
          reason: string
          descriptor: string | null
          refined_at: string | null
          attempts: number
          verified_employee_id: string | null
          verified_at: string | null
          photo_sha256: string | null
          completed_at: string | null
          closed_at: string | null
          created_at: string
          expires_at: string
        }
        Insert: {
          id?: string
          challenge_id: string
          branch_id?: string | null
          ip: unknown
          user_agent?: string | null
          candidate_ids: string[]
          candidate_distances: number[]
          reason?: string
          descriptor?: string | null
          refined_at?: string | null
          attempts?: number
          verified_employee_id?: string | null
          verified_at?: string | null
          photo_sha256?: string | null
          completed_at?: string | null
          closed_at?: string | null
          created_at?: string
          expires_at: string
        }
        Update: {
          id?: string
          challenge_id?: string
          branch_id?: string | null
          ip?: unknown
          user_agent?: string | null
          candidate_ids?: string[]
          candidate_distances?: number[]
          reason?: string
          descriptor?: string | null
          refined_at?: string | null
          attempts?: number
          verified_employee_id?: string | null
          verified_at?: string | null
          photo_sha256?: string | null
          completed_at?: string | null
          closed_at?: string | null
          created_at?: string
          expires_at?: string
        }
        Relationships: []
      }
      employees: {
        Row: {
          active: boolean
          biometric_deleted_at: string | null
          branch_id: string
          cedula: string
          consent_at: string | null
          consent_by: string | null
          consent_revoked_at: string | null
          consent_version: string | null
          created_at: string
          entry_time: string
          entry_times: Json
          full_name: string
          id: string
          no_lunch_days: number[]
          position: string
          updated_at: string
          work_days: number[]
        }
        Insert: {
          active?: boolean
          biometric_deleted_at?: string | null
          branch_id: string
          cedula: string
          consent_at?: string | null
          consent_by?: string | null
          consent_revoked_at?: string | null
          consent_version?: string | null
          created_at?: string
          entry_time: string
          entry_times?: Json
          full_name: string
          id?: string
          no_lunch_days?: number[]
          position: string
          updated_at?: string
          work_days?: number[]
        }
        Update: {
          active?: boolean
          biometric_deleted_at?: string | null
          branch_id?: string
          cedula?: string
          consent_at?: string | null
          consent_by?: string | null
          consent_revoked_at?: string | null
          consent_version?: string | null
          created_at?: string
          entry_time?: string
          entry_times?: Json
          full_name?: string
          id?: string
          no_lunch_days?: number[]
          position?: string
          updated_at?: string
          work_days?: number[]
        }
        Relationships: [
          {
            foreignKeyName: "employees_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
        ]
      }
      face_templates: {
        Row: {
          created_at: string
          created_by: string | null
          descriptor: string
          detection_score: number | null
          employee_id: string
          id: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          descriptor: string
          detection_score?: number | null
          employee_id: string
          id?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          descriptor?: string
          detection_score?: number | null
          employee_id?: string
          id?: string
        }
        Relationships: [
          {
            foreignKeyName: "face_templates_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
        ]
      }
      failed_attempts: {
        Row: {
          branch_id: string | null
          details: Json
          employee_id: string | null
          evidence_path: string | null
          id: string
          ip: unknown
          match_distance: number | null
          occurred_at: string
          reason: Database["public"]["Enums"]["failed_attempt_reason"]
          user_agent: string | null
        }
        Insert: {
          branch_id?: string | null
          details?: Json
          employee_id?: string | null
          evidence_path?: string | null
          id?: string
          ip?: unknown
          match_distance?: number | null
          occurred_at?: string
          reason: Database["public"]["Enums"]["failed_attempt_reason"]
          user_agent?: string | null
        }
        Update: {
          branch_id?: string | null
          details?: Json
          employee_id?: string | null
          evidence_path?: string | null
          id?: string
          ip?: unknown
          match_distance?: number | null
          occurred_at?: string
          reason?: Database["public"]["Enums"]["failed_attempt_reason"]
          user_agent?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "failed_attempts_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "failed_attempts_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
        ]
      }
      kiosk_challenges: {
        Row: {
          identification_method: string
          identification_reason: string | null
          branch_id: string | null
          consumed_at: string | null
          created_at: string
          employee_id: string | null
          evidence_path: string | null
          expires_at: string
          id: string
          identified_at: string | null
          ip: unknown
          marked_at: string | null
          match_distance: number | null
          scene_path: string | null
          steps: string[]
          user_agent: string | null
        }
        Insert: {
          identification_method?: string
          identification_reason?: string | null
          branch_id?: string | null
          consumed_at?: string | null
          created_at?: string
          employee_id?: string | null
          evidence_path?: string | null
          expires_at: string
          id?: string
          identified_at?: string | null
          ip: unknown
          marked_at?: string | null
          match_distance?: number | null
          scene_path?: string | null
          steps: string[]
          user_agent?: string | null
        }
        Update: {
          identification_method?: string
          identification_reason?: string | null
          branch_id?: string | null
          consumed_at?: string | null
          created_at?: string
          employee_id?: string | null
          evidence_path?: string | null
          expires_at?: string
          id?: string
          identified_at?: string | null
          ip?: unknown
          marked_at?: string | null
          match_distance?: number | null
          scene_path?: string | null
          steps?: string[]
          user_agent?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "kiosk_challenges_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kiosk_challenges_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
        ]
      }
      observations: {
        Row: {
          created_at: string
          created_by: string | null
          employee_id: string
          id: string
          note: string
          updated_at: string
          updated_by: string | null
          work_date: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          employee_id: string
          id?: string
          note: string
          updated_at?: string
          updated_by?: string | null
          work_date: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          employee_id?: string
          id?: string
          note?: string
          updated_at?: string
          updated_by?: string | null
          work_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "observations_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
        ]
      }
      permissions: {
        Row: {
          identification_method: string | null
          identification_reason: string | null
          branch_id: string | null
          challenge_id: string | null
          created_at: string
          employee_id: string
          evidence_path: string | null
          hours: number | null
          id: string
          ip: unknown
          kind: Database["public"]["Enums"]["permission_kind"]
          scene_path: string | null
          start_time: string | null
          work_date: string
        }
        Insert: {
          identification_method?: string | null
          identification_reason?: string | null
          branch_id?: string | null
          challenge_id?: string | null
          created_at?: string
          employee_id: string
          evidence_path?: string | null
          hours?: number | null
          id?: string
          ip?: unknown
          kind: Database["public"]["Enums"]["permission_kind"]
          scene_path?: string | null
          start_time?: string | null
          work_date: string
        }
        Update: {
          identification_method?: string | null
          identification_reason?: string | null
          branch_id?: string | null
          challenge_id?: string | null
          created_at?: string
          employee_id?: string
          evidence_path?: string | null
          hours?: number | null
          id?: string
          ip?: unknown
          kind?: Database["public"]["Enums"]["permission_kind"]
          scene_path?: string | null
          start_time?: string | null
          work_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "permissions_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "permissions_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
        ]
      }
      tolerance_periods: {
        Row: {
          created_at: string
          created_by: string | null
          entry_tolerance_minutes: number
          lunch_tolerance_minutes: number
          starts_on: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          entry_tolerance_minutes: number
          lunch_tolerance_minutes: number
          starts_on: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          entry_tolerance_minutes?: number
          lunch_tolerance_minutes?: number
          starts_on?: string
        }
        Relationships: []
      }
      rate_limits: {
        Row: {
          hits: number
          key: string
          window_start: string
        }
        Insert: {
          hits?: number
          key: string
          window_start: string
        }
        Update: {
          hits?: number
          key?: string
          window_start?: string
        }
        Relationships: []
      }
      kiosk_geofence: {
        Row: {
          id: number
          max_accuracy_m: number
          mode: string
          radius_m: number
          updated_at: string
        }
        Insert: {
          id?: number
          max_accuracy_m?: number
          mode?: string
          radius_m?: number
          updated_at?: string
        }
        Update: {
          id?: number
          max_accuracy_m?: number
          mode?: string
          radius_m?: number
          updated_at?: string
        }
        Relationships: []
      }
      kiosk_locations: {
        Row: {
          accuracy_m: number | null
          age_s: number | null
          allowed: boolean
          branch_id: string | null
          created_at: string
          distance_m: number | null
          geo_status: string
          id: number
          ip: unknown | null
          latitude: number | null
          longitude: number | null
          mode: string
          nearest_branch_id: string | null
          route: string
          user_agent: string | null
          verdict: string
        }
        Insert: {
          accuracy_m?: number | null
          age_s?: number | null
          allowed: boolean
          branch_id?: string | null
          created_at?: string
          distance_m?: number | null
          geo_status: string
          id?: number
          ip?: unknown | null
          latitude?: number | null
          longitude?: number | null
          mode: string
          nearest_branch_id?: string | null
          route: string
          user_agent?: string | null
          verdict: string
        }
        Update: {
          accuracy_m?: number | null
          age_s?: number | null
          allowed?: boolean
          branch_id?: string | null
          created_at?: string
          distance_m?: number | null
          geo_status?: string
          id?: number
          ip?: unknown | null
          latitude?: number | null
          longitude?: number | null
          mode?: string
          nearest_branch_id?: string | null
          route?: string
          user_agent?: string | null
          verdict?: string
        }
        Relationships: []
      }
      settings: {
        Row: {
          alert_lunch_excess: boolean
          alert_lunch_overdue: boolean
          alert_suspicious: boolean
          cooldown_seconds: number
          day_close_time: string
          default_exit_time: string
          entry_tolerance_minutes: number
          evidence_cleanup_enabled: boolean
          evidence_enabled: boolean
          evidence_retention_days: number
          face_match_threshold: number
          half_day_exit_time: string
          id: number
          liveness_steps: number
          lunch_alert_grace_minutes: number
          lunch_allowed_minutes: number
          lunch_tolerance_minutes: number
          no_lunch_after_time: string
          suspicious_attempts_threshold: number
          suspicious_window_minutes: number
          updated_at: string
          updated_by: string | null
          work_days: number[]
        }
        Insert: {
          alert_lunch_excess?: boolean
          alert_lunch_overdue?: boolean
          alert_suspicious?: boolean
          cooldown_seconds?: number
          day_close_time?: string
          default_exit_time?: string
          entry_tolerance_minutes?: number
          evidence_cleanup_enabled?: boolean
          evidence_enabled?: boolean
          evidence_retention_days?: number
          face_match_threshold?: number
          half_day_exit_time?: string
          id?: number
          liveness_steps?: number
          lunch_alert_grace_minutes?: number
          lunch_allowed_minutes?: number
          lunch_tolerance_minutes?: number
          no_lunch_after_time?: string
          suspicious_attempts_threshold?: number
          suspicious_window_minutes?: number
          updated_at?: string
          updated_by?: string | null
          work_days?: number[]
        }
        Update: {
          alert_lunch_excess?: boolean
          alert_lunch_overdue?: boolean
          alert_suspicious?: boolean
          cooldown_seconds?: number
          day_close_time?: string
          default_exit_time?: string
          entry_tolerance_minutes?: number
          evidence_cleanup_enabled?: boolean
          evidence_enabled?: boolean
          evidence_retention_days?: number
          face_match_threshold?: number
          half_day_exit_time?: string
          id?: number
          liveness_steps?: number
          lunch_alert_grace_minutes?: number
          lunch_allowed_minutes?: number
          lunch_tolerance_minutes?: number
          no_lunch_after_time?: string
          suspicious_attempts_threshold?: number
          suspicious_window_minutes?: number
          updated_at?: string
          updated_by?: string | null
          work_days?: number[]
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      admin_delete_biometrics: {
        Args: { p_employee_id: string }
        Returns: number
      }
      admin_delete_employee: {
        Args: { p_actor_id: string; p_employee_id: string }
        Returns: Json
      }
      admin_enroll_face: {
        Args: {
          p_descriptors: Json
          p_employee_id: string
          p_scores?: number[]
        }
        Returns: number
      }
      admin_enroll_face_authorized: {
        Args: { p_descriptors: Json; p_different_from: string[]; p_employee_id: string; p_scores: number[] }
        Returns: number
      }
      admin_face_similar_candidates: {
        Args: { p_descriptors: Json; p_employee_id: string }
        Returns: { authorized_at: string | null; branch_name: string; distance: number; employee_id: string; full_name: string; threshold: number }[]
      }
      admin_pin_branch_hashes: {
        Args: { p_employee_id: string }
        Returns: { employee_id: string; pin_hash: string }[]
      }
      admin_pin_overview: {
        Args: never
        Returns: { active: boolean; branch_id: string; branch_name: string; employee_id: string; full_name: string; has_consent: boolean; last_photo: string | null; locked_until: string | null; pin_configured: boolean; pin_enabled: boolean; pin_set_at: string | null; position: string; similar_names: string[]; templates: number }[]
      }
      admin_pin_reset: {
        Args: { p_actor_id: string; p_employee_id: string }
        Returns: undefined
      }
      admin_pin_set_enabled: {
        Args: { p_actor_id: string; p_employee_id: string; p_enabled: boolean }
        Returns: boolean
      }
      admin_pin_start_setup: {
        Args: { p_actor_id: string; p_employee_id: string; p_setup_hash: string; p_ttl_seconds?: number }
        Returns: string
      }
      admin_pin_store: {
        Args: { p_actor_id: string; p_checked: string[]; p_employee_id: string; p_pin_hash: string; p_setup_hash?: string }
        Returns: undefined
      }
      admin_pin_unlock: {
        Args: { p_actor_id: string; p_employee_id: string }
        Returns: undefined
      }
      kiosk_identify_face: {
        Args: { p_branch_id?: string; p_descriptor: string; p_extra_employee_ids?: string[]; p_frames?: Json; p_limit?: number }
        Returns: { branch_id: string; distance: number; employee_id: string; frame_distances: number[]; full_name: string; pin_locked: boolean; pin_ready: boolean; similar_to: string[] }[]
      }
      kiosk_pin_cancel: {
        Args: { p_ip: unknown; p_session_id: string; p_user_agent: string }
        Returns: string[]
      }
      kiosk_pin_complete: {
        Args: { p_evidence_path: string; p_ip: unknown; p_photo_sha256: string; p_scene_path: string; p_session_id: string; p_user_agent: string }
        Returns: string
      }
      kiosk_pin_settle: {
        Args: { p_employee_id?: string; p_pin_hash?: string; p_session_id: string }
        Returns: Json
      }
      kiosk_pin_status: {
        Args: { p_session_id: string }
        Returns: string
      }
      kiosk_pin_take_attempt: {
        Args: { p_ip: unknown; p_session_id: string; p_user_agent: string }
        Returns: { employee_id: string; pin_hash: string }[]
      }
      admin_record_consent: {
        Args: { p_employee_id: string; p_version: string }
        Returns: string
      }
      cleanup_kiosk_data: {
        Args: { p_evidence_before?: string }
        Returns: Json
      }
      detect_lunch_overdue: {
        Args: never
        Returns: {
          branch_id: string | null
          channels: string[]
          created_at: string
          dedupe_key: string
          employee_id: string | null
          error: string | null
          id: string
          message: string
          payload: Json
          sent_at: string | null
          status: Database["public"]["Enums"]["alert_status"]
          type: Database["public"]["Enums"]["alert_type"]
          work_date: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "alerts"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      detect_suspicious_attempts: {
        Args: never
        Returns: {
          branch_id: string | null
          channels: string[]
          created_at: string
          dedupe_key: string
          employee_id: string | null
          error: string | null
          id: string
          message: string
          payload: Json
          sent_at: string | null
          status: Database["public"]["Enums"]["alert_status"]
          type: Database["public"]["Enums"]["alert_type"]
          work_date: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "alerts"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      is_admin: { Args: never; Returns: boolean }
      kiosk_employee_status: {
        Args: { p_employee_id: string }
        Returns: {
          day_complete: boolean
          next_event: Database["public"]["Enums"]["attendance_event_type"]
          seconds_since_last: number
        }[]
      }
      admin_face_other_branch_lookalike: {
        Args: { p_employee_id: string }
        Returns: {
          branch_name: string
          distance: number
          full_name: string
        }[]
      }
      kiosk_match_face: {
        Args: { p_branch_id?: string; p_descriptor: string; p_extra_employee_ids?: string[]; p_limit?: number }
        Returns: {
          branch_id: string
          distance: number
          employee_id: string
          full_name: string
        }[]
      }
      kiosk_register_attendance: {
        Args: {
          p_challenge_id: string
          p_event_type: Database["public"]["Enums"]["attendance_event_type"]
          p_ip: unknown
          p_ticket_ttl_seconds?: number
        }
        Returns: {
          branch_id: string
          employee_id: string
          event_id: string
          event_type: Database["public"]["Enums"]["attendance_event_type"]
          occurred_at: string
          work_date: string
        }[]
      }
      kiosk_register_permission: {
        Args: {
          p_challenge_id: string
          p_hours: number
          p_ip: unknown
          p_kind: Database["public"]["Enums"]["permission_kind"]
          p_start: string
          p_ticket_ttl_seconds?: number
        }
        Returns: {
          created_at: string
          employee_id: string
          hours: number
          kind: Database["public"]["Enums"]["permission_kind"]
          permission_id: string
          start_time: string
          work_date: string
        }[]
      }
      kiosk_resolve_branch: { Args: { p_ip: unknown }; Returns: string }
      next_attendance_event: {
        Args: { p_last: Database["public"]["Enums"]["attendance_event_type"] }
        Returns: Database["public"]["Enums"]["attendance_event_type"]
      }
      rate_limit_hit: {
        Args: { p_key: string; p_max: number; p_window_seconds: number }
        Returns: {
          allowed: boolean
          hits: number
        }[]
      }
    }
    Enums: {
      alert_status: "pendiente_envio" | "enviada" | "error"
      alert_type:
        | "exceso_almuerzo"
        | "almuerzo_sin_regreso"
        | "intentos_sospechosos"
      attendance_event_type:
        | "ENTRADA"
        | "SALIDA_ALMUERZO"
        | "REGRESO_ALMUERZO"
        | "SALIDA_FINAL"
      failed_attempt_reason:
        | "ip_no_permitida"
        | "movil_detectado"
        | "liveness_fallido"
        | "cara_desconocida"
        | "ambiguedad"
        | "reto_invalido"
        | "fuera_de_orden"
        | "cooldown"
        | "jornada_completa"
        | "empleado_inactivo"
        | "rate_limit"
        | "datos_invalidos"
      permission_kind: "dia_completo" | "horas"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      alert_status: ["pendiente_envio", "enviada", "error"],
      alert_type: [
        "exceso_almuerzo",
        "almuerzo_sin_regreso",
        "intentos_sospechosos",
      ],
      attendance_event_type: [
        "ENTRADA",
        "SALIDA_ALMUERZO",
        "REGRESO_ALMUERZO",
        "SALIDA_FINAL",
      ],
      failed_attempt_reason: [
        "ip_no_permitida",
        "movil_detectado",
        "liveness_fallido",
        "cara_desconocida",
        "ambiguedad",
        "reto_invalido",
        "fuera_de_orden",
        "cooldown",
        "jornada_completa",
        "empleado_inactivo",
        "rate_limit",
        "datos_invalidos",
      ],
      permission_kind: ["dia_completo", "horas"],
    },
  },
} as const
