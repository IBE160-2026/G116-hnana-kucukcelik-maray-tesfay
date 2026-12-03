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
      ai_calls: {
        Row: {
          cache_creation_input_tokens: number
          cache_read_input_tokens: number
          cost_estimate_usd: number
          created_at: string
          duration_ms: number
          id: string
          input_tokens: number
          job_id: string | null
          kind: string
          model: string
          outcome: string
          output_tokens: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          cache_creation_input_tokens?: number
          cache_read_input_tokens?: number
          cost_estimate_usd?: number
          created_at?: string
          duration_ms?: number
          id?: string
          input_tokens?: number
          job_id?: string | null
          kind: string
          model: string
          outcome: string
          output_tokens?: number
          user_id: string
        }
        Update: {
          cache_creation_input_tokens?: number
          cache_read_input_tokens?: number
          cost_estimate_usd?: number
          created_at?: string
          duration_ms?: number
          id?: string
          input_tokens?: number
          job_id?: string | null
          kind?: string
          model?: string
          outcome?: string
          output_tokens?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_calls_job_owner_fkey"
            columns: ["job_id", "user_id"]
            isOneToOne: false
            referencedRelation: "generation_job_report"
            referencedColumns: ["job_id", "user_id"]
          },
          {
            foreignKeyName: "ai_calls_job_owner_fkey"
            columns: ["job_id", "user_id"]
            isOneToOne: false
            referencedRelation: "generation_jobs"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      courses: {
        Row: {
          created_at: string
          id: string
          name: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          name: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          user_id?: string
        }
        Relationships: []
      }
      document_pages: {
        Row: {
          document_id: string
          id: string
          page_number: number
          text: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          document_id: string
          id?: string
          page_number: number
          text?: string
          user_id: string
        }
        Update: {
          document_id?: string
          id?: string
          page_number?: number
          text?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "document_pages_document_owner_fkey"
            columns: ["document_id", "user_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      documents: {
        Row: {
          course_id: string
          created_at: string
          detail_level: string | null
          detected_language: string | null
          file_name: string
          id: string
          output_language: string | null
          page_count: number | null
          size_bytes: number
          status: string
          storage_path: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          course_id: string
          created_at?: string
          detail_level?: string | null
          detected_language?: string | null
          file_name: string
          id?: string
          output_language?: string | null
          page_count?: number | null
          size_bytes: number
          status?: string
          storage_path: string
          user_id: string
        }
        Update: {
          course_id?: string
          created_at?: string
          detail_level?: string | null
          detected_language?: string | null
          file_name?: string
          id?: string
          output_language?: string | null
          page_count?: number | null
          size_bytes?: number
          status?: string
          storage_path?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "documents_course_owner_fkey"
            columns: ["course_id", "user_id"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      flashcard_marks: {
        Row: {
          flashcard_id: string
          id: string
          mark: string
          marked_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          flashcard_id: string
          id?: string
          mark: string
          marked_at?: string
          user_id: string
        }
        Update: {
          flashcard_id?: string
          id?: string
          mark?: string
          marked_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "flashcard_marks_flashcard_owner_fkey"
            columns: ["flashcard_id", "user_id"]
            isOneToOne: false
            referencedRelation: "flashcards"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      flashcards: {
        Row: {
          back: string
          created_at: string
          document_id: string
          edited_at: string | null
          edited_by_user: boolean
          front: string
          generation_job_id: string
          id: string
          position: number
          source_pages: number[]
          unverified_reason: string | null
          user_id: string
          verification_status: string
        }
        ComputedFields: never
        Insert: {
          back: string
          created_at?: string
          document_id: string
          edited_at?: string | null
          edited_by_user?: boolean
          front: string
          generation_job_id: string
          id?: string
          position: number
          source_pages: number[]
          unverified_reason?: string | null
          user_id: string
          verification_status?: string
        }
        Update: {
          back?: string
          created_at?: string
          document_id?: string
          edited_at?: string | null
          edited_by_user?: boolean
          front?: string
          generation_job_id?: string
          id?: string
          position?: number
          source_pages?: number[]
          unverified_reason?: string | null
          user_id?: string
          verification_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "flashcards_document_owner_fkey"
            columns: ["document_id", "user_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "flashcards_job_owner_fkey"
            columns: ["generation_job_id", "user_id"]
            isOneToOne: false
            referencedRelation: "generation_job_report"
            referencedColumns: ["job_id", "user_id"]
          },
          {
            foreignKeyName: "flashcards_job_owner_fkey"
            columns: ["generation_job_id", "user_id"]
            isOneToOne: false
            referencedRelation: "generation_jobs"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      generation_jobs: {
        Row: {
          conflict_retry_count: number
          created_at: string
          detail_level: string
          document_id: string
          edit_baseline_at: string
          failure_code: string | null
          failure_reason: string | null
          finished_at: string | null
          grounded_checked_count: number | null
          grounded_flagged_count: number | null
          heartbeat_at: string
          id: string
          output_language: string
          planned_steps: string[]
          retry_count: number
          status: string
          steps_done: string[]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          conflict_retry_count?: number
          created_at?: string
          detail_level: string
          document_id: string
          edit_baseline_at?: string
          failure_code?: string | null
          failure_reason?: string | null
          finished_at?: string | null
          grounded_checked_count?: number | null
          grounded_flagged_count?: number | null
          heartbeat_at?: string
          id?: string
          output_language: string
          planned_steps?: string[]
          retry_count?: number
          status?: string
          steps_done?: string[]
          user_id: string
        }
        Update: {
          conflict_retry_count?: number
          created_at?: string
          detail_level?: string
          document_id?: string
          edit_baseline_at?: string
          failure_code?: string | null
          failure_reason?: string | null
          finished_at?: string | null
          grounded_checked_count?: number | null
          grounded_flagged_count?: number | null
          heartbeat_at?: string
          id?: string
          output_language?: string
          planned_steps?: string[]
          retry_count?: number
          status?: string
          steps_done?: string[]
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "generation_jobs_document_owner_fkey"
            columns: ["document_id", "user_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      key_concepts: {
        Row: {
          created_at: string
          definition: string
          document_id: string
          edited_at: string | null
          edited_by_user: boolean
          generation_job_id: string
          id: string
          position: number
          source_pages: number[]
          term: string
          unverified_reason: string | null
          user_id: string
          verification_status: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          definition: string
          document_id: string
          edited_at?: string | null
          edited_by_user?: boolean
          generation_job_id: string
          id?: string
          position: number
          source_pages: number[]
          term: string
          unverified_reason?: string | null
          user_id: string
          verification_status?: string
        }
        Update: {
          created_at?: string
          definition?: string
          document_id?: string
          edited_at?: string | null
          edited_by_user?: boolean
          generation_job_id?: string
          id?: string
          position?: number
          source_pages?: number[]
          term?: string
          unverified_reason?: string | null
          user_id?: string
          verification_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "key_concepts_document_owner_fkey"
            columns: ["document_id", "user_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "key_concepts_job_owner_fkey"
            columns: ["generation_job_id", "user_id"]
            isOneToOne: false
            referencedRelation: "generation_job_report"
            referencedColumns: ["job_id", "user_id"]
          },
          {
            foreignKeyName: "key_concepts_job_owner_fkey"
            columns: ["generation_job_id", "user_id"]
            isOneToOne: false
            referencedRelation: "generation_jobs"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      profiles: {
        Row: {
          created_at: string
          processing_notice_ack_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          processing_notice_ack_at?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          processing_notice_ack_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      question_answers: {
        Row: {
          answer_text: string | null
          answered_at: string
          attempt_id: string
          chosen_option: number | null
          feedback: string | null
          question_id: string
          user_id: string
          verdict: string
        }
        ComputedFields: never
        Insert: {
          answer_text?: string | null
          answered_at?: string
          attempt_id: string
          chosen_option?: number | null
          feedback?: string | null
          question_id: string
          user_id: string
          verdict: string
        }
        Update: {
          answer_text?: string | null
          answered_at?: string
          attempt_id?: string
          chosen_option?: number | null
          feedback?: string | null
          question_id?: string
          user_id?: string
          verdict?: string
        }
        Relationships: [
          {
            foreignKeyName: "question_answers_attempt_fkey"
            columns: ["attempt_id", "user_id"]
            isOneToOne: false
            referencedRelation: "quiz_attempts"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "question_answers_question_fkey"
            columns: ["question_id", "user_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      question_skips: {
        Row: {
          attempt_id: string
          question_id: string
          skipped_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          attempt_id: string
          question_id: string
          skipped_at?: string
          user_id: string
        }
        Update: {
          attempt_id?: string
          question_id?: string
          skipped_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "question_skips_attempt_fkey"
            columns: ["attempt_id", "user_id"]
            isOneToOne: false
            referencedRelation: "quiz_attempts"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "question_skips_question_fkey"
            columns: ["question_id", "user_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      questions: {
        Row: {
          correct_option: number | null
          created_at: string
          document_id: string
          edited_at: string | null
          edited_by_user: boolean
          explanation: string | null
          generation_job_id: string
          id: string
          model_answer: string | null
          options: string[] | null
          position: number
          question: string
          source_pages: number[]
          type: string
          unverified_reason: string | null
          user_id: string
          verification_status: string
        }
        ComputedFields: never
        Insert: {
          correct_option?: number | null
          created_at?: string
          document_id: string
          edited_at?: string | null
          edited_by_user?: boolean
          explanation?: string | null
          generation_job_id: string
          id?: string
          model_answer?: string | null
          options?: string[] | null
          position: number
          question: string
          source_pages: number[]
          type: string
          unverified_reason?: string | null
          user_id: string
          verification_status?: string
        }
        Update: {
          correct_option?: number | null
          created_at?: string
          document_id?: string
          edited_at?: string | null
          edited_by_user?: boolean
          explanation?: string | null
          generation_job_id?: string
          id?: string
          model_answer?: string | null
          options?: string[] | null
          position?: number
          question?: string
          source_pages?: number[]
          type?: string
          unverified_reason?: string | null
          user_id?: string
          verification_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "questions_document_owner_fkey"
            columns: ["document_id", "user_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "questions_job_owner_fkey"
            columns: ["generation_job_id", "user_id"]
            isOneToOne: false
            referencedRelation: "generation_job_report"
            referencedColumns: ["job_id", "user_id"]
          },
          {
            foreignKeyName: "questions_job_owner_fkey"
            columns: ["generation_job_id", "user_id"]
            isOneToOne: false
            referencedRelation: "generation_jobs"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      quiz_attempt_questions: {
        Row: {
          attempt_id: string
          position: number
          question_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          attempt_id: string
          position: number
          question_id: string
          user_id: string
        }
        Update: {
          attempt_id?: string
          position?: number
          question_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "quiz_attempt_questions_attempt_fkey"
            columns: ["attempt_id", "user_id"]
            isOneToOne: false
            referencedRelation: "quiz_attempts"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "quiz_attempt_questions_question_fkey"
            columns: ["question_id", "user_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      quiz_attempts: {
        Row: {
          course_id: string
          document_id: string | null
          finished_at: string | null
          id: string
          score: number | null
          started_at: string
          total: number | null
          user_id: string
          weak_point_count_after: number | null
        }
        ComputedFields: never
        Insert: {
          course_id: string
          document_id?: string | null
          finished_at?: string | null
          id?: string
          score?: number | null
          started_at?: string
          total?: number | null
          user_id: string
          weak_point_count_after?: number | null
        }
        Update: {
          course_id?: string
          document_id?: string | null
          finished_at?: string | null
          id?: string
          score?: number | null
          started_at?: string
          total?: number | null
          user_id?: string
          weak_point_count_after?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "quiz_attempts_course_fkey"
            columns: ["course_id", "user_id"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "quiz_attempts_document_fkey"
            columns: ["document_id", "course_id", "user_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id", "course_id", "user_id"]
          },
        ]
      }
      summary_points: {
        Row: {
          created_at: string
          document_id: string
          edited_at: string | null
          edited_by_user: boolean
          generation_job_id: string
          id: string
          point_index: number
          section_first_page: number
          section_index: number
          section_last_page: number
          section_title: string
          source_pages: number[]
          text: string
          unverified_reason: string | null
          user_id: string
          verification_status: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          document_id: string
          edited_at?: string | null
          edited_by_user?: boolean
          generation_job_id: string
          id?: string
          point_index: number
          section_first_page: number
          section_index: number
          section_last_page: number
          section_title: string
          source_pages: number[]
          text: string
          unverified_reason?: string | null
          user_id: string
          verification_status?: string
        }
        Update: {
          created_at?: string
          document_id?: string
          edited_at?: string | null
          edited_by_user?: boolean
          generation_job_id?: string
          id?: string
          point_index?: number
          section_first_page?: number
          section_index?: number
          section_last_page?: number
          section_title?: string
          source_pages?: number[]
          text?: string
          unverified_reason?: string | null
          user_id?: string
          verification_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "summary_points_document_owner_fkey"
            columns: ["document_id", "user_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "summary_points_job_owner_fkey"
            columns: ["generation_job_id", "user_id"]
            isOneToOne: false
            referencedRelation: "generation_job_report"
            referencedColumns: ["job_id", "user_id"]
          },
          {
            foreignKeyName: "summary_points_job_owner_fkey"
            columns: ["generation_job_id", "user_id"]
            isOneToOne: false
            referencedRelation: "generation_jobs"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
    }
    Views: {
      generation_job_report: {
        Row: {
          cache_creation_input_tokens: number | null
          cache_read_input_tokens: number | null
          call_count: number | null
          conflict_retry_count: number | null
          cost_estimate_usd: number | null
          created_at: string | null
          document_id: string | null
          failure_code: string | null
          failure_reason: string | null
          finished_at: string | null
          flagged_share: number | null
          grounded_checked_count: number | null
          grounded_flagged_count: number | null
          input_tokens: number | null
          job_id: string | null
          output_tokens: number | null
          retry_count: number | null
          status: string | null
          sum_call_duration_ms: number | null
          user_id: string | null
          wall_duration_ms: number | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "generation_jobs_document_owner_fkey"
            columns: ["document_id", "user_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      weak_points: {
        Row: {
          answered_at: string | null
          attempt_id: string | null
          course_id: string | null
          document_id: string | null
          question_id: string | null
          user_id: string | null
          verdict: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "question_answers_attempt_fkey"
            columns: ["attempt_id", "user_id"]
            isOneToOne: false
            referencedRelation: "quiz_attempts"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "question_answers_question_fkey"
            columns: ["question_id", "user_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
    }
    Functions: {
      _material_collapse: { Args: { t: string }; Returns: string }
      _material_normalise: { Args: { t: string }; Returns: string }
      _material_trim: { Args: { t: string }; Returns: string }
      answer_question: {
        Args: {
          p_attempt_id: string
          p_chosen_option: number
          p_question_id: string
        }
        Returns: Json
      }
      edit_flashcard: {
        Args: { p_back: string; p_front: string; p_id: string }
        Returns: Json
      }
      edit_key_concept: {
        Args: { p_definition: string; p_id: string; p_term: string }
        Returns: Json
      }
      edit_question: {
        Args: {
          p_correct_option: number
          p_explanation: string
          p_id: string
          p_model_answer: string
          p_options: string[]
          p_question: string
        }
        Returns: Json
      }
      edit_summary_point: {
        Args: { p_id: string; p_text: string }
        Returns: Json
      }
      finish_qa_call: {
        Args: {
          p_cache_creation_input_tokens: number
          p_cache_read_input_tokens: number
          p_cost_estimate_usd: number
          p_duration_ms: number
          p_id: string
          p_input_tokens: number
          p_model: string
          p_outcome: string
          p_output_tokens: number
        }
        Returns: undefined
      }
      question_edit_detail: { Args: { p_id: string }; Returns: Json }
      quiz_attempt_finish: {
        Args: { p_attempt_id: string; p_user_id: string }
        Returns: {
          course_id: string
          document_id: string | null
          finished_at: string | null
          id: string
          score: number | null
          started_at: string
          total: number | null
          user_id: string
          weak_point_count_after: number | null
        }
        SetofOptions: {
          from: "*"
          to: "quiz_attempts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      quiz_attempt_has_question: {
        Args: {
          p_attempt_id: string
          p_document_id: string
          p_question_id: string
          p_user_id: string
        }
        Returns: boolean
      }
      quiz_attempt_is_complete: {
        Args: { p_attempt_id: string; p_document_id: string; p_user_id: string }
        Returns: boolean
      }
      replace_material: {
        Args: { job_id: string; kind: string; rows: Json }
        Returns: undefined
      }
      reserve_qa_call: {
        Args: { p_model: string }
        Returns: {
          admitted: boolean
          created_at: string
          id: string
        }[]
      }
      retry_generation_job: {
        Args: { p_confirm?: boolean; p_job_id: string }
        Returns: undefined
      }
      short_answer_context: {
        Args: { p_attempt_id: string; p_question_id: string; p_user_id: string }
        Returns: Json
      }
      short_answer_result: {
        Args: {
          p_already_answered: boolean
          p_already_skipped: boolean
          p_attempt: Omit<
            Database["public"]["Tables"]["quiz_attempts"]["Row"],
            Database["public"]["Tables"]["quiz_attempts"]["ComputedFields"]
          >
          p_question_id: string
          p_source_pages: number[]
          p_unverified_reason: string
        }
        Returns: Json
      }
      skip_question: {
        Args: { p_attempt_id: string; p_question_id: string; p_user_id: string }
        Returns: Json
      }
      start_generation_job: {
        Args: {
          p_confirm: boolean
          p_detail_level: string
          p_document_id: string
          p_kind: string
          p_output_language: string
        }
        Returns: Json
      }
      start_weak_points_quiz: { Args: { p_course_id: string }; Returns: Json }
      submit_short_answer: {
        Args: {
          p_answer_text: string
          p_attempt_id: string
          p_feedback: string
          p_question_id: string
          p_user_id: string
          p_verdict: string
        }
        Returns: Json
      }
      weak_point_detail: { Args: { p_question_id: string }; Returns: Json }
    }
    Enums: {
      [_ in never]: never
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
    Enums: {},
  },
} as const
