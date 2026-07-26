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
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      admin_audit_log: {
        Row: {
          action: string
          admin_id: string | null
          created_at: string
          id: string
          metadata: Json | null
          reason: string | null
          target_id: string | null
          target_table: string | null
        }
        Insert: {
          action: string
          admin_id?: string | null
          created_at?: string
          id?: string
          metadata?: Json | null
          reason?: string | null
          target_id?: string | null
          target_table?: string | null
        }
        Update: {
          action?: string
          admin_id?: string | null
          created_at?: string
          id?: string
          metadata?: Json | null
          reason?: string | null
          target_id?: string | null
          target_table?: string | null
        }
        Relationships: []
      }
      app_roles: {
        Row: {
          business_id: string
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Insert: {
          business_id?: string
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          business_id?: string
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "app_roles_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      applications: {
        Row: {
          additional_info: string | null
          appeal_reason: string
          business_id: string
          email: string
          first_name: string
          goals_projects: string | null
          heard_about_us: Database["public"]["Enums"]["heard_about_us"]
          id: string
          last_name: string
          legal_company_name: string | null
          nonprofit_affiliation: string | null
          phone: string | null
          receive_updates: boolean | null
          reviewed_at: string | null
          reviewed_by: string | null
          status: Database["public"]["Enums"]["application_status"] | null
          submitted_at: string | null
        }
        Insert: {
          additional_info?: string | null
          appeal_reason: string
          business_id?: string
          email: string
          first_name: string
          goals_projects?: string | null
          heard_about_us: Database["public"]["Enums"]["heard_about_us"]
          id?: string
          last_name: string
          legal_company_name?: string | null
          nonprofit_affiliation?: string | null
          phone?: string | null
          receive_updates?: boolean | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: Database["public"]["Enums"]["application_status"] | null
          submitted_at?: string | null
        }
        Update: {
          additional_info?: string | null
          appeal_reason?: string
          business_id?: string
          email?: string
          first_name?: string
          goals_projects?: string | null
          heard_about_us?: Database["public"]["Enums"]["heard_about_us"]
          id?: string
          last_name?: string
          legal_company_name?: string | null
          nonprofit_affiliation?: string | null
          phone?: string | null
          receive_updates?: boolean | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: Database["public"]["Enums"]["application_status"] | null
          submitted_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "applications_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      billing: {
        Row: {
          amount: number
          booking_id: string | null
          business_id: string
          created_at: string | null
          description: string
          event_id: string | null
          id: string
          status: Database["public"]["Enums"]["payment_status"] | null
          stripe_session_id: string | null
          type: Database["public"]["Enums"]["billing_type"]
          updated_at: string | null
          user_id: string
        }
        Insert: {
          amount: number
          booking_id?: string | null
          business_id?: string
          created_at?: string | null
          description: string
          event_id?: string | null
          id?: string
          status?: Database["public"]["Enums"]["payment_status"] | null
          stripe_session_id?: string | null
          type: Database["public"]["Enums"]["billing_type"]
          updated_at?: string | null
          user_id: string
        }
        Update: {
          amount?: number
          booking_id?: string | null
          business_id?: string
          created_at?: string | null
          description?: string
          event_id?: string | null
          id?: string
          status?: Database["public"]["Enums"]["payment_status"] | null
          stripe_session_id?: string | null
          type?: Database["public"]["Enums"]["billing_type"]
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "billing_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "billing_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      billing_events: {
        Row: {
          amount: number | null
          business_id: string
          created_at: string
          created_by: string | null
          currency: string | null
          event_type: string
          id: string
          invoice_id: string | null
          meta: Json
          notes: string | null
          subscription_id: string | null
        }
        Insert: {
          amount?: number | null
          business_id: string
          created_at?: string
          created_by?: string | null
          currency?: string | null
          event_type: string
          id?: string
          invoice_id?: string | null
          meta?: Json
          notes?: string | null
          subscription_id?: string | null
        }
        Update: {
          amount?: number | null
          business_id?: string
          created_at?: string
          created_by?: string | null
          currency?: string | null
          event_type?: string
          id?: string
          invoice_id?: string | null
          meta?: Json
          notes?: string | null
          subscription_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "billing_events_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "billing_events_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "billing_events_subscription_id_fkey"
            columns: ["subscription_id"]
            isOneToOne: false
            referencedRelation: "subscriptions"
            referencedColumns: ["id"]
          },
        ]
      }
      booking_policies: {
        Row: {
          business_id: string
          description: string | null
          key: string
          updated_at: string
          value: Json
        }
        Insert: {
          business_id?: string
          description?: string | null
          key: string
          updated_at?: string
          value: Json
        }
        Update: {
          business_id?: string
          description?: string | null
          key?: string
          updated_at?: string
          value?: Json
        }
        Relationships: [
          {
            foreignKeyName: "booking_policies_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      booking_type_blocks: {
        Row: {
          booking_type_id: string
          id: string
          space_id: string
        }
        Insert: {
          booking_type_id: string
          id?: string
          space_id: string
        }
        Update: {
          booking_type_id?: string
          id?: string
          space_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "booking_type_blocks_booking_type_id_fkey"
            columns: ["booking_type_id"]
            isOneToOne: false
            referencedRelation: "booking_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_type_blocks_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      booking_types: {
        Row: {
          business_id: string | null
          created_at: string
          description: string | null
          id: string
          name: string
        }
        Insert: {
          business_id?: string | null
          created_at?: string
          description?: string | null
          id: string
          name: string
        }
        Update: {
          business_id?: string | null
          created_at?: string
          description?: string | null
          id?: string
          name?: string
        }
        Relationships: [
          {
            foreignKeyName: "booking_types_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      bookings: {
        Row: {
          admin_override: boolean
          attendees: number
          booking_type_id: string | null
          business_id: string
          cancellation_reason: string | null
          cleaning_fee: number
          created_at: string
          description: string | null
          end_time: string
          hourly_rate: number
          hours_consumed: number | null
          id: string
          is_event: boolean
          is_private: boolean | null
          overage_charge: number | null
          payment_status: Database["public"]["Enums"]["payment_status"]
          privacy_addon: number
          privacy_mode: Database["public"]["Enums"]["privacy_mode"]
          space_id: string
          start_time: string
          status: Database["public"]["Enums"]["booking_status"]
          stripe_session_id: string | null
          title: string
          total_amount: number
          updated_at: string
          user_id: string
          within_allowed_window: boolean | null
        }
        Insert: {
          admin_override?: boolean
          attendees?: number
          booking_type_id?: string | null
          business_id?: string
          cancellation_reason?: string | null
          cleaning_fee?: number
          created_at?: string
          description?: string | null
          end_time: string
          hourly_rate?: number
          hours_consumed?: number | null
          id?: string
          is_event?: boolean
          is_private?: boolean | null
          overage_charge?: number | null
          payment_status?: Database["public"]["Enums"]["payment_status"]
          privacy_addon?: number
          privacy_mode?: Database["public"]["Enums"]["privacy_mode"]
          space_id: string
          start_time: string
          status?: Database["public"]["Enums"]["booking_status"]
          stripe_session_id?: string | null
          title: string
          total_amount?: number
          updated_at?: string
          user_id: string
          within_allowed_window?: boolean | null
        }
        Update: {
          admin_override?: boolean
          attendees?: number
          booking_type_id?: string | null
          business_id?: string
          cancellation_reason?: string | null
          cleaning_fee?: number
          created_at?: string
          description?: string | null
          end_time?: string
          hourly_rate?: number
          hours_consumed?: number | null
          id?: string
          is_event?: boolean
          is_private?: boolean | null
          overage_charge?: number | null
          payment_status?: Database["public"]["Enums"]["payment_status"]
          privacy_addon?: number
          privacy_mode?: Database["public"]["Enums"]["privacy_mode"]
          space_id?: string
          start_time?: string
          status?: Database["public"]["Enums"]["booking_status"]
          stripe_session_id?: string | null
          title?: string
          total_amount?: number
          updated_at?: string
          user_id?: string
          within_allowed_window?: boolean | null
        }
        Relationships: [
          {
            foreignKeyName: "bookings_booking_type_id_fkey"
            columns: ["booking_type_id"]
            isOneToOne: false
            referencedRelation: "booking_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bookings_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bookings_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      business_modules: {
        Row: {
          business_id: string
          enabled: boolean
          id: string
          module_key: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          business_id: string
          enabled?: boolean
          id?: string
          module_key: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          business_id?: string
          enabled?: boolean
          id?: string
          module_key?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "business_modules_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      businesses: {
        Row: {
          agreement_accepted_at: string | null
          agreement_status: string
          agreement_updated_at: string
          branding: Json
          created_at: string
          custom_domain: string | null
          custom_notes: string | null
          custom_price_annual: number | null
          custom_price_monthly: number | null
          feature_overrides: Json
          id: string
          name: string
          package_id: string | null
          slug: string
          status: string
          status_message: string | null
          status_reason: string | null
          subdomain: string | null
          updated_at: string
        }
        Insert: {
          agreement_accepted_at?: string | null
          agreement_status?: string
          agreement_updated_at?: string
          branding?: Json
          created_at?: string
          custom_domain?: string | null
          custom_notes?: string | null
          custom_price_annual?: number | null
          custom_price_monthly?: number | null
          feature_overrides?: Json
          id?: string
          name: string
          package_id?: string | null
          slug: string
          status?: string
          status_message?: string | null
          status_reason?: string | null
          subdomain?: string | null
          updated_at?: string
        }
        Update: {
          agreement_accepted_at?: string | null
          agreement_status?: string
          agreement_updated_at?: string
          branding?: Json
          created_at?: string
          custom_domain?: string | null
          custom_notes?: string | null
          custom_price_annual?: number | null
          custom_price_monthly?: number | null
          feature_overrides?: Json
          id?: string
          name?: string
          package_id?: string | null
          slug?: string
          status?: string
          status_message?: string | null
          status_reason?: string | null
          subdomain?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "businesses_package_id_fkey"
            columns: ["package_id"]
            isOneToOne: false
            referencedRelation: "platform_packages"
            referencedColumns: ["id"]
          },
        ]
      }
      chat_messages: {
        Row: {
          business_id: string
          channel: string
          created_at: string | null
          id: string
          message: string
          user_id: string
          user_name: string
        }
        Insert: {
          business_id?: string
          channel?: string
          created_at?: string | null
          id?: string
          message: string
          user_id: string
          user_name?: string
        }
        Update: {
          business_id?: string
          channel?: string
          created_at?: string | null
          id?: string
          message?: string
          user_id?: string
          user_name?: string
        }
        Relationships: [
          {
            foreignKeyName: "chat_messages_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      collaborative_sessions: {
        Row: {
          check_in_time: string
          check_out_time: string | null
          created_at: string
          id: string
          notes: string | null
          party_size: number
          space_id: string
          user_id: string
          with_immediate_family: boolean
        }
        Insert: {
          check_in_time?: string
          check_out_time?: string | null
          created_at?: string
          id?: string
          notes?: string | null
          party_size?: number
          space_id: string
          user_id: string
          with_immediate_family?: boolean
        }
        Update: {
          check_in_time?: string
          check_out_time?: string | null
          created_at?: string
          id?: string
          notes?: string | null
          party_size?: number
          space_id?: string
          user_id?: string
          with_immediate_family?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "collaborative_sessions_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      custom_roles: {
        Row: {
          business_id: string
          created_at: string
          created_by: string | null
          description: string | null
          id: string
          name: string
          permissions: Json
          updated_at: string
        }
        Insert: {
          business_id: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          name: string
          permissions?: Json
          updated_at?: string
        }
        Update: {
          business_id?: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          name?: string
          permissions?: Json
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "custom_roles_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      event_access_log: {
        Row: {
          action: string
          created_at: string
          currency: string | null
          effective_price: number | null
          event_id: string | null
          id: string
          metadata: Json
          source: string | null
          user_id: string | null
          viewer_role: string | null
        }
        Insert: {
          action: string
          created_at?: string
          currency?: string | null
          effective_price?: number | null
          event_id?: string | null
          id?: string
          metadata?: Json
          source?: string | null
          user_id?: string | null
          viewer_role?: string | null
        }
        Update: {
          action?: string
          created_at?: string
          currency?: string | null
          effective_price?: number | null
          event_id?: string | null
          id?: string
          metadata?: Json
          source?: string | null
          user_id?: string | null
          viewer_role?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "event_access_log_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
        ]
      }
      event_host_permissions: {
        Row: {
          active: boolean
          created_at: string
          expires_at: string | null
          granted_by: string | null
          id: string
          notes: string | null
          source: string
          stripe_subscription_id: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          active?: boolean
          created_at?: string
          expires_at?: string | null
          granted_by?: string | null
          id?: string
          notes?: string | null
          source?: string
          stripe_subscription_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          active?: boolean
          created_at?: string
          expires_at?: string | null
          granted_by?: string | null
          id?: string
          notes?: string | null
          source?: string
          stripe_subscription_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      event_messages: {
        Row: {
          author_id: string
          body: string
          business_id: string
          created_at: string
          event_id: string
          id: string
        }
        Insert: {
          author_id: string
          body: string
          business_id?: string
          created_at?: string
          event_id: string
          id?: string
        }
        Update: {
          author_id?: string
          body?: string
          business_id?: string
          created_at?: string
          event_id?: string
          id?: string
        }
        Relationships: [
          {
            foreignKeyName: "event_messages_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "event_messages_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
        ]
      }
      event_tickets: {
        Row: {
          amount_paid: number
          business_id: string
          checked_in_at: string | null
          confirmed_at: string | null
          created_at: string
          event_id: string
          id: string
          notes: string | null
          purchased_at: string
          quantity: number
          refunded_at: string | null
          status: string
          stripe_payment_intent_id: string | null
          stripe_session_id: string | null
          ticket_type: string
          updated_at: string
          user_id: string
        }
        Insert: {
          amount_paid?: number
          business_id?: string
          checked_in_at?: string | null
          confirmed_at?: string | null
          created_at?: string
          event_id: string
          id?: string
          notes?: string | null
          purchased_at?: string
          quantity?: number
          refunded_at?: string | null
          status?: string
          stripe_payment_intent_id?: string | null
          stripe_session_id?: string | null
          ticket_type?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          amount_paid?: number
          business_id?: string
          checked_in_at?: string | null
          confirmed_at?: string | null
          created_at?: string
          event_id?: string
          id?: string
          notes?: string | null
          purchased_at?: string
          quantity?: number
          refunded_at?: string | null
          status?: string
          stripe_payment_intent_id?: string | null
          stripe_session_id?: string | null
          ticket_type?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "event_tickets_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "event_tickets_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
        ]
      }
      events: {
        Row: {
          banner_url: string | null
          booking_id: string | null
          booking_type: string | null
          business_id: string
          cancellation_reason: string | null
          cancelled_at: string | null
          capacity: number
          category: string | null
          cleaning_fee: number
          created_at: string | null
          created_by: string
          description: string
          end_time: string
          event_status: string
          free_tickets: number | null
          host_id: string | null
          host_payout_amount: number
          id: string
          insurance_document_url: string | null
          is_high_risk: boolean
          is_public: boolean | null
          location_details: string | null
          location_type: string
          member_price: number | null
          nonmember_price: number | null
          online_url: string | null
          paid_tickets: number | null
          participation: string
          payment_status: Database["public"]["Enums"]["payment_status"] | null
          requires_approval: boolean | null
          requires_insurance: boolean
          revenue: number | null
          review_status: string
          serves_alcohol: boolean
          space_cost: number
          space_id: string
          start_time: string
          tags: string[] | null
          ticket_price: number | null
          tickets_free_total: number | null
          tickets_sold: number | null
          tickets_total: number | null
          title: string
          total_revenue: number | null
          updated_at: string | null
        }
        Insert: {
          banner_url?: string | null
          booking_id?: string | null
          booking_type?: string | null
          business_id?: string
          cancellation_reason?: string | null
          cancelled_at?: string | null
          capacity: number
          category?: string | null
          cleaning_fee?: number
          created_at?: string | null
          created_by: string
          description: string
          end_time: string
          event_status?: string
          free_tickets?: number | null
          host_id?: string | null
          host_payout_amount?: number
          id?: string
          insurance_document_url?: string | null
          is_high_risk?: boolean
          is_public?: boolean | null
          location_details?: string | null
          location_type?: string
          member_price?: number | null
          nonmember_price?: number | null
          online_url?: string | null
          paid_tickets?: number | null
          participation?: string
          payment_status?: Database["public"]["Enums"]["payment_status"] | null
          requires_approval?: boolean | null
          requires_insurance?: boolean
          revenue?: number | null
          review_status?: string
          serves_alcohol?: boolean
          space_cost?: number
          space_id: string
          start_time: string
          tags?: string[] | null
          ticket_price?: number | null
          tickets_free_total?: number | null
          tickets_sold?: number | null
          tickets_total?: number | null
          title: string
          total_revenue?: number | null
          updated_at?: string | null
        }
        Update: {
          banner_url?: string | null
          booking_id?: string | null
          booking_type?: string | null
          business_id?: string
          cancellation_reason?: string | null
          cancelled_at?: string | null
          capacity?: number
          category?: string | null
          cleaning_fee?: number
          created_at?: string | null
          created_by?: string
          description?: string
          end_time?: string
          event_status?: string
          free_tickets?: number | null
          host_id?: string | null
          host_payout_amount?: number
          id?: string
          insurance_document_url?: string | null
          is_high_risk?: boolean
          is_public?: boolean | null
          location_details?: string | null
          location_type?: string
          member_price?: number | null
          nonmember_price?: number | null
          online_url?: string | null
          paid_tickets?: number | null
          participation?: string
          payment_status?: Database["public"]["Enums"]["payment_status"] | null
          requires_approval?: boolean | null
          requires_insurance?: boolean
          revenue?: number | null
          review_status?: string
          serves_alcohol?: boolean
          space_cost?: number
          space_id?: string
          start_time?: string
          tags?: string[] | null
          ticket_price?: number | null
          tickets_free_total?: number | null
          tickets_sold?: number | null
          tickets_total?: number | null
          title?: string
          total_revenue?: number | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "events_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "events_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "events_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      invoices: {
        Row: {
          amount_due: number
          amount_paid: number
          amount_refunded: number
          business_id: string
          created_at: string
          currency: string
          due_at: string | null
          external_ref: string | null
          failed_at: string | null
          failure_reason: string | null
          id: string
          invoice_number: string
          issued_at: string
          last_retry_at: string | null
          line_items: Json
          paid_at: string | null
          payment_method_id: string | null
          pdf_url: string | null
          period_end: string | null
          period_start: string | null
          retry_count: number
          status: string
          subscription_id: string | null
          updated_at: string
        }
        Insert: {
          amount_due?: number
          amount_paid?: number
          amount_refunded?: number
          business_id: string
          created_at?: string
          currency?: string
          due_at?: string | null
          external_ref?: string | null
          failed_at?: string | null
          failure_reason?: string | null
          id?: string
          invoice_number: string
          issued_at?: string
          last_retry_at?: string | null
          line_items?: Json
          paid_at?: string | null
          payment_method_id?: string | null
          pdf_url?: string | null
          period_end?: string | null
          period_start?: string | null
          retry_count?: number
          status?: string
          subscription_id?: string | null
          updated_at?: string
        }
        Update: {
          amount_due?: number
          amount_paid?: number
          amount_refunded?: number
          business_id?: string
          created_at?: string
          currency?: string
          due_at?: string | null
          external_ref?: string | null
          failed_at?: string | null
          failure_reason?: string | null
          id?: string
          invoice_number?: string
          issued_at?: string
          last_retry_at?: string | null
          line_items?: Json
          paid_at?: string | null
          payment_method_id?: string | null
          pdf_url?: string | null
          period_end?: string | null
          period_start?: string | null
          retry_count?: number
          status?: string
          subscription_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "invoices_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_payment_method_id_fkey"
            columns: ["payment_method_id"]
            isOneToOne: false
            referencedRelation: "payment_methods"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_subscription_id_fkey"
            columns: ["subscription_id"]
            isOneToOne: false
            referencedRelation: "subscriptions"
            referencedColumns: ["id"]
          },
        ]
      }
      member_cap_settings: {
        Row: {
          business_id: string | null
          cap_limit: number
          id: string
          updated_at: string | null
          updated_by: string | null
        }
        Insert: {
          business_id?: string | null
          cap_limit?: number
          id?: string
          updated_at?: string | null
          updated_by?: string | null
        }
        Update: {
          business_id?: string | null
          cap_limit?: number
          id?: string
          updated_at?: string | null
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "member_cap_settings_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      members: {
        Row: {
          agreement_end_date: string | null
          agreement_start_date: string | null
          auto_renewal: boolean | null
          business_id: string
          created_at: string
          hours_period_start: string
          hours_remaining_this_month: number | null
          hours_used_this_month: number
          id: string
          membership_type_id: string | null
          notes: string | null
          status: Database["public"]["Enums"]["membership_status"]
          stripe_customer_id: string | null
          stripe_subscription_id: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          agreement_end_date?: string | null
          agreement_start_date?: string | null
          auto_renewal?: boolean | null
          business_id?: string
          created_at?: string
          hours_period_start?: string
          hours_remaining_this_month?: number | null
          hours_used_this_month?: number
          id?: string
          membership_type_id?: string | null
          notes?: string | null
          status?: Database["public"]["Enums"]["membership_status"]
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          agreement_end_date?: string | null
          agreement_start_date?: string | null
          auto_renewal?: boolean | null
          business_id?: string
          created_at?: string
          hours_period_start?: string
          hours_remaining_this_month?: number | null
          hours_used_this_month?: number
          id?: string
          membership_type_id?: string | null
          notes?: string | null
          status?: Database["public"]["Enums"]["membership_status"]
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "members_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "members_membership_type_id_fkey"
            columns: ["membership_type_id"]
            isOneToOne: false
            referencedRelation: "membership_types"
            referencedColumns: ["id"]
          },
        ]
      }
      membership_types: {
        Row: {
          agreement_months: number | null
          allows_collaborative: boolean
          business_id: string
          created_at: string
          description: string | null
          discount_12_months: number | null
          discount_6_months: number | null
          display_order: number
          hours_included: number
          id: string
          is_active: boolean
          max_private_hours_per_month: number | null
          monthly_fee: number
          name: string
          overage_rate: number
        }
        Insert: {
          agreement_months?: number | null
          allows_collaborative?: boolean
          business_id?: string
          created_at?: string
          description?: string | null
          discount_12_months?: number | null
          discount_6_months?: number | null
          display_order?: number
          hours_included?: number
          id?: string
          is_active?: boolean
          max_private_hours_per_month?: number | null
          monthly_fee?: number
          name: string
          overage_rate?: number
        }
        Update: {
          agreement_months?: number | null
          allows_collaborative?: boolean
          business_id?: string
          created_at?: string
          description?: string | null
          discount_12_months?: number | null
          discount_6_months?: number | null
          display_order?: number
          hours_included?: number
          id?: string
          is_active?: boolean
          max_private_hours_per_month?: number | null
          monthly_fee?: number
          name?: string
          overage_rate?: number
        }
        Relationships: [
          {
            foreignKeyName: "membership_types_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      message_thread_participants: {
        Row: {
          created_at: string
          id: string
          last_read_at: string | null
          muted_at: string | null
          role: Database["public"]["Enums"]["thread_participant_role"]
          thread_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          last_read_at?: string | null
          muted_at?: string | null
          role?: Database["public"]["Enums"]["thread_participant_role"]
          thread_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          last_read_at?: string | null
          muted_at?: string | null
          role?: Database["public"]["Enums"]["thread_participant_role"]
          thread_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "message_thread_participants_thread_id_fkey"
            columns: ["thread_id"]
            isOneToOne: false
            referencedRelation: "message_threads"
            referencedColumns: ["id"]
          },
        ]
      }
      message_threads: {
        Row: {
          booking_id: string | null
          business_id: string | null
          created_at: string
          created_by: string
          event_id: string | null
          id: string
          kind: Database["public"]["Enums"]["thread_kind"]
          last_message_at: string
          subject: string | null
          updated_at: string
        }
        Insert: {
          booking_id?: string | null
          business_id?: string | null
          created_at?: string
          created_by: string
          event_id?: string | null
          id?: string
          kind: Database["public"]["Enums"]["thread_kind"]
          last_message_at?: string
          subject?: string | null
          updated_at?: string
        }
        Update: {
          booking_id?: string | null
          business_id?: string | null
          created_at?: string
          created_by?: string
          event_id?: string | null
          id?: string
          kind?: Database["public"]["Enums"]["thread_kind"]
          last_message_at?: string
          subject?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "message_threads_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "message_threads_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "message_threads_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
        ]
      }
      messages: {
        Row: {
          attachments: Json
          body: string
          context_ref: Json | null
          created_at: string
          id: string
          sender_id: string | null
          system: boolean
          thread_id: string
        }
        Insert: {
          attachments?: Json
          body: string
          context_ref?: Json | null
          created_at?: string
          id?: string
          sender_id?: string | null
          system?: boolean
          thread_id: string
        }
        Update: {
          attachments?: Json
          body?: string
          context_ref?: Json | null
          created_at?: string
          id?: string
          sender_id?: string | null
          system?: boolean
          thread_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "messages_thread_id_fkey"
            columns: ["thread_id"]
            isOneToOne: false
            referencedRelation: "message_threads"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          action_url: string | null
          business_id: string
          created_at: string
          email_dispatched_at: string | null
          email_template_key: string | null
          event_id: string | null
          id: string
          is_read: boolean
          message: string
          metadata: Json | null
          source_action: string | null
          source_id: string | null
          source_table: string | null
          title: string
          type: string
          updated_at: string | null
          user_id: string
        }
        Insert: {
          action_url?: string | null
          business_id?: string
          created_at?: string
          email_dispatched_at?: string | null
          email_template_key?: string | null
          event_id?: string | null
          id?: string
          is_read?: boolean
          message: string
          metadata?: Json | null
          source_action?: string | null
          source_id?: string | null
          source_table?: string | null
          title: string
          type?: string
          updated_at?: string | null
          user_id: string
        }
        Update: {
          action_url?: string | null
          business_id?: string
          created_at?: string
          email_dispatched_at?: string | null
          email_template_key?: string | null
          event_id?: string | null
          id?: string
          is_read?: boolean
          message?: string
          metadata?: Json | null
          source_action?: string | null
          source_id?: string | null
          source_table?: string | null
          title?: string
          type?: string
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      package_features: {
        Row: {
          enabled: boolean
          feature_key: string
          package_id: string
          updated_at: string
        }
        Insert: {
          enabled?: boolean
          feature_key: string
          package_id: string
          updated_at?: string
        }
        Update: {
          enabled?: boolean
          feature_key?: string
          package_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "package_features_feature_key_fkey"
            columns: ["feature_key"]
            isOneToOne: false
            referencedRelation: "platform_features"
            referencedColumns: ["key"]
          },
          {
            foreignKeyName: "package_features_package_id_fkey"
            columns: ["package_id"]
            isOneToOne: false
            referencedRelation: "platform_packages"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_methods: {
        Row: {
          brand: string | null
          business_id: string
          created_at: string
          exp_month: number | null
          exp_year: number | null
          external_ref: string | null
          holder_name: string | null
          id: string
          is_default: boolean
          last4: string | null
          type: string
          updated_at: string
        }
        Insert: {
          brand?: string | null
          business_id: string
          created_at?: string
          exp_month?: number | null
          exp_year?: number | null
          external_ref?: string | null
          holder_name?: string | null
          id?: string
          is_default?: boolean
          last4?: string | null
          type?: string
          updated_at?: string
        }
        Update: {
          brand?: string | null
          business_id?: string
          created_at?: string
          exp_month?: number | null
          exp_year?: number | null
          external_ref?: string | null
          holder_name?: string | null
          id?: string
          is_default?: boolean
          last4?: string | null
          type?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_methods_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_features: {
        Row: {
          description: string | null
          key: string
          label: string
          price_annual: number
          price_monthly: number
          sort_order: number
        }
        Insert: {
          description?: string | null
          key: string
          label: string
          price_annual?: number
          price_monthly?: number
          sort_order?: number
        }
        Update: {
          description?: string | null
          key?: string
          label?: string
          price_annual?: number
          price_monthly?: number
          sort_order?: number
        }
        Relationships: []
      }
      platform_packages: {
        Row: {
          created_at: string
          description: string | null
          id: string
          is_active: boolean
          name: string
          price_annual: number
          price_monthly: number
          slug: string
          sort_order: number
          updated_at: string
        }
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          is_active?: boolean
          name: string
          price_annual?: number
          price_monthly?: number
          slug: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          is_active?: boolean
          name?: string
          price_annual?: number
          price_monthly?: number
          slug?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      pricing_history: {
        Row: {
          business_id: string
          change_type: string
          changed_by: string | null
          created_at: string
          custom_price_annual: number | null
          custom_price_monthly: number | null
          effective_from: string
          effective_price_annual: number | null
          effective_price_monthly: number | null
          id: string
          notes: string | null
          package_id: string | null
          package_name_snapshot: string | null
          package_price_annual: number | null
          package_price_monthly: number | null
          source: string
        }
        Insert: {
          business_id: string
          change_type: string
          changed_by?: string | null
          created_at?: string
          custom_price_annual?: number | null
          custom_price_monthly?: number | null
          effective_from?: string
          effective_price_annual?: number | null
          effective_price_monthly?: number | null
          id?: string
          notes?: string | null
          package_id?: string | null
          package_name_snapshot?: string | null
          package_price_annual?: number | null
          package_price_monthly?: number | null
          source: string
        }
        Update: {
          business_id?: string
          change_type?: string
          changed_by?: string | null
          created_at?: string
          custom_price_annual?: number | null
          custom_price_monthly?: number | null
          effective_from?: string
          effective_price_annual?: number | null
          effective_price_monthly?: number | null
          id?: string
          notes?: string | null
          package_id?: string | null
          package_name_snapshot?: string | null
          package_price_annual?: number | null
          package_price_monthly?: number | null
          source?: string
        }
        Relationships: [
          {
            foreignKeyName: "pricing_history_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pricing_history_package_id_fkey"
            columns: ["package_id"]
            isOneToOne: false
            referencedRelation: "platform_packages"
            referencedColumns: ["id"]
          },
        ]
      }
      pricing_rules: {
        Row: {
          business_id: string
          cleaning_fee: number
          created_at: string
          hourly_rate: number
          id: string
          included_hours_apply: boolean
          is_active: boolean
          membership_type_id: string | null
          notes: string | null
          overage_rate: number
          privacy_addon: number
          privacy_mode: Database["public"]["Enums"]["privacy_mode"] | null
          space_id: string | null
          updated_at: string
        }
        Insert: {
          business_id?: string
          cleaning_fee?: number
          created_at?: string
          hourly_rate?: number
          id?: string
          included_hours_apply?: boolean
          is_active?: boolean
          membership_type_id?: string | null
          notes?: string | null
          overage_rate?: number
          privacy_addon?: number
          privacy_mode?: Database["public"]["Enums"]["privacy_mode"] | null
          space_id?: string | null
          updated_at?: string
        }
        Update: {
          business_id?: string
          cleaning_fee?: number
          created_at?: string
          hourly_rate?: number
          id?: string
          included_hours_apply?: boolean
          is_active?: boolean
          membership_type_id?: string | null
          notes?: string | null
          overage_rate?: number
          privacy_addon?: number
          privacy_mode?: Database["public"]["Enums"]["privacy_mode"] | null
          space_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "pricing_rules_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pricing_rules_membership_type_id_fkey"
            columns: ["membership_type_id"]
            isOneToOne: false
            referencedRelation: "membership_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pricing_rules_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          avatar_url: string | null
          business_id: string
          created_at: string
          email: string
          first_name: string
          id: string
          last_name: string
          phone: string | null
          updated_at: string
        }
        Insert: {
          avatar_url?: string | null
          business_id?: string
          created_at?: string
          email: string
          first_name?: string
          id: string
          last_name?: string
          phone?: string | null
          updated_at?: string
        }
        Update: {
          avatar_url?: string | null
          business_id?: string
          created_at?: string
          email?: string
          first_name?: string
          id?: string
          last_name?: string
          phone?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "profiles_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      spaces: {
        Row: {
          allows_collaborative: boolean
          base_hourly_rate: number
          business_id: string
          capacity: number
          color: string | null
          created_at: string
          description: string | null
          display_order: number
          features: string[] | null
          id: string
          is_active: boolean
          is_bookable: boolean
          is_container: boolean
          name: string
          parent_space_id: string | null
          restricted_to_membership_id: string | null
          type: Database["public"]["Enums"]["space_type"]
          updated_at: string
        }
        Insert: {
          allows_collaborative?: boolean
          base_hourly_rate?: number
          business_id?: string
          capacity?: number
          color?: string | null
          created_at?: string
          description?: string | null
          display_order?: number
          features?: string[] | null
          id: string
          is_active?: boolean
          is_bookable?: boolean
          is_container?: boolean
          name: string
          parent_space_id?: string | null
          restricted_to_membership_id?: string | null
          type: Database["public"]["Enums"]["space_type"]
          updated_at?: string
        }
        Update: {
          allows_collaborative?: boolean
          base_hourly_rate?: number
          business_id?: string
          capacity?: number
          color?: string | null
          created_at?: string
          description?: string | null
          display_order?: number
          features?: string[] | null
          id?: string
          is_active?: boolean
          is_bookable?: boolean
          is_container?: boolean
          name?: string
          parent_space_id?: string | null
          restricted_to_membership_id?: string | null
          type?: Database["public"]["Enums"]["space_type"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "spaces_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "spaces_parent_space_id_fkey"
            columns: ["parent_space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "spaces_restricted_to_membership_id_fkey"
            columns: ["restricted_to_membership_id"]
            isOneToOne: false
            referencedRelation: "membership_types"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_availability: {
        Row: {
          business_id: string
          created_at: string
          day_of_week: number
          end_minute: number
          id: string
          start_minute: number
          updated_at: string
          user_id: string
        }
        Insert: {
          business_id?: string
          created_at?: string
          day_of_week: number
          end_minute: number
          id?: string
          start_minute: number
          updated_at?: string
          user_id: string
        }
        Update: {
          business_id?: string
          created_at?: string
          day_of_week?: number
          end_minute?: number
          id?: string
          start_minute?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "staff_availability_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_event_assignments: {
        Row: {
          business_id: string
          created_at: string
          event_id: string
          id: string
          role: string
          user_id: string
        }
        Insert: {
          business_id?: string
          created_at?: string
          event_id: string
          id?: string
          role?: string
          user_id: string
        }
        Update: {
          business_id?: string
          created_at?: string
          event_id?: string
          id?: string
          role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "staff_event_assignments_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_event_assignments_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_members: {
        Row: {
          active: boolean
          business_id: string
          created_at: string
          id: string
          notes: string | null
          role: string
          updated_at: string
          user_id: string
        }
        Insert: {
          active?: boolean
          business_id?: string
          created_at?: string
          id?: string
          notes?: string | null
          role?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          active?: boolean
          business_id?: string
          created_at?: string
          id?: string
          notes?: string | null
          role?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "staff_members_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_shifts: {
        Row: {
          business_id: string
          created_at: string
          end_time: string
          id: string
          notes: string | null
          role: string
          space_id: string | null
          start_time: string
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          business_id?: string
          created_at?: string
          end_time: string
          id?: string
          notes?: string | null
          role?: string
          space_id?: string | null
          start_time: string
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          business_id?: string
          created_at?: string
          end_time?: string
          id?: string
          notes?: string | null
          role?: string
          space_id?: string | null
          start_time?: string
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "staff_shifts_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_shifts_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_time_off: {
        Row: {
          business_id: string
          created_at: string
          end_time: string
          id: string
          reason: string | null
          start_time: string
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          business_id?: string
          created_at?: string
          end_time: string
          id?: string
          reason?: string | null
          start_time: string
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          business_id?: string
          created_at?: string
          end_time?: string
          id?: string
          reason?: string | null
          start_time?: string
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "staff_time_off_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      stripe_customers: {
        Row: {
          business_id: string
          created_at: string | null
          customer_id: string
          deleted_at: string | null
          id: number
          updated_at: string | null
          user_id: string
        }
        Insert: {
          business_id?: string
          created_at?: string | null
          customer_id: string
          deleted_at?: string | null
          id?: never
          updated_at?: string | null
          user_id: string
        }
        Update: {
          business_id?: string
          created_at?: string | null
          customer_id?: string
          deleted_at?: string | null
          id?: never
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "stripe_customers_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      stripe_orders: {
        Row: {
          amount_subtotal: number
          amount_total: number
          business_id: string
          checkout_session_id: string
          created_at: string | null
          currency: string
          customer_id: string
          deleted_at: string | null
          id: number
          payment_intent_id: string
          payment_status: string
          status: Database["public"]["Enums"]["stripe_order_status"]
          updated_at: string | null
        }
        Insert: {
          amount_subtotal: number
          amount_total: number
          business_id?: string
          checkout_session_id: string
          created_at?: string | null
          currency: string
          customer_id: string
          deleted_at?: string | null
          id?: never
          payment_intent_id: string
          payment_status: string
          status?: Database["public"]["Enums"]["stripe_order_status"]
          updated_at?: string | null
        }
        Update: {
          amount_subtotal?: number
          amount_total?: number
          business_id?: string
          checkout_session_id?: string
          created_at?: string | null
          currency?: string
          customer_id?: string
          deleted_at?: string | null
          id?: never
          payment_intent_id?: string
          payment_status?: string
          status?: Database["public"]["Enums"]["stripe_order_status"]
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "stripe_orders_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      stripe_subscriptions: {
        Row: {
          business_id: string
          cancel_at_period_end: boolean | null
          created_at: string | null
          current_period_end: number | null
          current_period_start: number | null
          customer_id: string
          deleted_at: string | null
          id: number
          payment_method_brand: string | null
          payment_method_last4: string | null
          price_id: string | null
          status: Database["public"]["Enums"]["stripe_subscription_status"]
          subscription_id: string | null
          updated_at: string | null
        }
        Insert: {
          business_id?: string
          cancel_at_period_end?: boolean | null
          created_at?: string | null
          current_period_end?: number | null
          current_period_start?: number | null
          customer_id: string
          deleted_at?: string | null
          id?: never
          payment_method_brand?: string | null
          payment_method_last4?: string | null
          price_id?: string | null
          status: Database["public"]["Enums"]["stripe_subscription_status"]
          subscription_id?: string | null
          updated_at?: string | null
        }
        Update: {
          business_id?: string
          cancel_at_period_end?: boolean | null
          created_at?: string | null
          current_period_end?: number | null
          current_period_start?: number | null
          customer_id?: string
          deleted_at?: string | null
          id?: never
          payment_method_brand?: string | null
          payment_method_last4?: string | null
          price_id?: string | null
          status?: Database["public"]["Enums"]["stripe_subscription_status"]
          subscription_id?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "stripe_subscriptions_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      studio_booking_rules: {
        Row: {
          applies_to_membership_types: string[] | null
          booking_type: string | null
          cleaning_fee_amount: number | null
          cleaning_fee_threshold_attendees: number | null
          cleaning_fee_threshold_hours: number | null
          created_at: string | null
          day_of_week: number | null
          end_time: string | null
          id: string
          min_advance_hours: number | null
          rule_type: string
          start_time: string | null
          studio_id: string
        }
        Insert: {
          applies_to_membership_types?: string[] | null
          booking_type?: string | null
          cleaning_fee_amount?: number | null
          cleaning_fee_threshold_attendees?: number | null
          cleaning_fee_threshold_hours?: number | null
          created_at?: string | null
          day_of_week?: number | null
          end_time?: string | null
          id?: string
          min_advance_hours?: number | null
          rule_type: string
          start_time?: string | null
          studio_id: string
        }
        Update: {
          applies_to_membership_types?: string[] | null
          booking_type?: string | null
          cleaning_fee_amount?: number | null
          cleaning_fee_threshold_attendees?: number | null
          cleaning_fee_threshold_hours?: number | null
          created_at?: string | null
          day_of_week?: number | null
          end_time?: string | null
          id?: string
          min_advance_hours?: number | null
          rule_type?: string
          start_time?: string | null
          studio_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "studio_booking_rules_studio_id_fkey"
            columns: ["studio_id"]
            isOneToOne: false
            referencedRelation: "studios"
            referencedColumns: ["id"]
          },
        ]
      }
      studios: {
        Row: {
          base_rate_private: number | null
          base_rate_shared: number | null
          capacity: number
          created_at: string | null
          description: string | null
          id: string
          is_available: boolean | null
          name: string
          permanently_occupied_by_membership_type: string | null
        }
        Insert: {
          base_rate_private?: number | null
          base_rate_shared?: number | null
          capacity: number
          created_at?: string | null
          description?: string | null
          id: string
          is_available?: boolean | null
          name: string
          permanently_occupied_by_membership_type?: string | null
        }
        Update: {
          base_rate_private?: number | null
          base_rate_shared?: number | null
          capacity?: number
          created_at?: string | null
          description?: string | null
          id?: string
          is_available?: boolean | null
          name?: string
          permanently_occupied_by_membership_type?: string | null
        }
        Relationships: []
      }
      subscriptions: {
        Row: {
          billing_interval: string
          business_id: string
          cancel_at: string | null
          canceled_at: string | null
          created_at: string
          currency: string
          current_period_end: string
          current_period_start: string
          external_ref: string | null
          id: string
          metadata: Json
          next_renewal_at: string
          package_id: string | null
          paused_at: string | null
          price_amount: number
          status: string
          trial_ends_at: string | null
          updated_at: string
        }
        Insert: {
          billing_interval?: string
          business_id: string
          cancel_at?: string | null
          canceled_at?: string | null
          created_at?: string
          currency?: string
          current_period_end?: string
          current_period_start?: string
          external_ref?: string | null
          id?: string
          metadata?: Json
          next_renewal_at?: string
          package_id?: string | null
          paused_at?: string | null
          price_amount?: number
          status?: string
          trial_ends_at?: string | null
          updated_at?: string
        }
        Update: {
          billing_interval?: string
          business_id?: string
          cancel_at?: string | null
          canceled_at?: string | null
          created_at?: string
          currency?: string
          current_period_end?: string
          current_period_start?: string
          external_ref?: string | null
          id?: string
          metadata?: Json
          next_renewal_at?: string
          package_id?: string | null
          paused_at?: string | null
          price_amount?: number
          status?: string
          trial_ends_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "subscriptions_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: true
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscriptions_package_id_fkey"
            columns: ["package_id"]
            isOneToOne: false
            referencedRelation: "platform_packages"
            referencedColumns: ["id"]
          },
        ]
      }
      user_custom_roles: {
        Row: {
          assigned_by: string | null
          business_id: string
          created_at: string
          custom_role_id: string
          id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          assigned_by?: string | null
          business_id: string
          created_at?: string
          custom_role_id: string
          id?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          assigned_by?: string | null
          business_id?: string
          created_at?: string
          custom_role_id?: string
          id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_custom_roles_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_custom_roles_custom_role_id_fkey"
            columns: ["custom_role_id"]
            isOneToOne: false
            referencedRelation: "custom_roles"
            referencedColumns: ["id"]
          },
        ]
      }
      webhook_events: {
        Row: {
          created_at: string
          error: string | null
          event_id: string | null
          event_type: string | null
          headers: Json | null
          id: string
          payload: Json | null
          processed_at: string | null
          signature_valid: boolean
          source: string
          status: string
        }
        Insert: {
          created_at?: string
          error?: string | null
          event_id?: string | null
          event_type?: string | null
          headers?: Json | null
          id?: string
          payload?: Json | null
          processed_at?: string | null
          signature_valid?: boolean
          source?: string
          status?: string
        }
        Update: {
          created_at?: string
          error?: string | null
          event_id?: string | null
          event_type?: string | null
          headers?: Json | null
          id?: string
          payload?: Json | null
          processed_at?: string | null
          signature_valid?: boolean
          source?: string
          status?: string
        }
        Relationships: []
      }
    }
    Views: {
      analytics_membership_flow: {
        Row: {
          business_id: string | null
          joined: number | null
          lost: number | null
          week: string | null
        }
        Relationships: [
          {
            foreignKeyName: "members_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      analytics_revenue_streams: {
        Row: {
          business_id: string | null
          day: string | null
          gross_cents: number | null
        }
        Relationships: [
          {
            foreignKeyName: "stripe_orders_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      analytics_space_utilization: {
        Row: {
          booked_hours: number | null
          space_id: string | null
          week: string | null
        }
        Relationships: [
          {
            foreignKeyName: "bookings_space_id_fkey"
            columns: ["space_id"]
            isOneToOne: false
            referencedRelation: "spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      analytics_staff_performance: {
        Row: {
          events_hosted: number | null
          role: string | null
          shifts_scheduled: number | null
          staff_id: string | null
          user_id: string | null
        }
        Relationships: []
      }
      analytics_ticket_velocity: {
        Row: {
          day: string | null
          event_id: string | null
          tickets_sold: number | null
        }
        Relationships: [
          {
            foreignKeyName: "event_tickets_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
        ]
      }
      analytics_user_growth: {
        Row: {
          day: string | null
          new_users: number | null
        }
        Relationships: []
      }
    }
    Functions: {
      assert_business_active: {
        Args: { _business: string }
        Returns: undefined
      }
      business_has_feature: {
        Args: { _business_id: string; _feature_key: string }
        Returns: boolean
      }
      business_module_enabled: {
        Args: { _business_id: string; _module_key: string }
        Returns: boolean
      }
      can_book_space: {
        Args: { _space_id: string; _user_id: string }
        Returns: boolean
      }
      can_create_content: {
        Args: {
          _privacy_mode?: Database["public"]["Enums"]["privacy_mode"]
          _user_id: string
        }
        Returns: boolean
      }
      can_host_event: { Args: { _user_id: string }; Returns: boolean }
      can_use_booking_type: {
        Args: { _booking_type_id: string; _user_id: string }
        Returns: boolean
      }
      check_booking_hours: {
        Args: { _hours: number; _user_id: string }
        Returns: Json
      }
      current_tenant_id: { Args: never; Returns: string }
      current_user_can_access_business: {
        Args: { _business_id: string }
        Returns: boolean
      }
      effective_event_price: {
        Args: { _event_id: string; _user_id: string }
        Returns: number
      }
      enqueue_notification: {
        Args: {
          _action: string
          _business: string
          _email_template?: string
          _id: string
          _message: string
          _metadata?: Json
          _table: string
          _title: string
          _type?: string
          _user: string
        }
        Returns: string
      }
      ensure_user_setup: { Args: never; Returns: undefined }
      exec_sql: { Args: { query: string }; Returns: Json }
      has_custom_permission: {
        Args: {
          _business_id: string
          _min_level?: string
          _module: string
          _user_id: string
        }
        Returns: boolean
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      is_platform_admin: { Args: never; Returns: boolean }
      is_staff: { Args: { _user_id: string }; Returns: boolean }
      is_thread_participant: {
        Args: { _thread: string; _user: string }
        Returns: boolean
      }
      issue_booking_cancellation_credit: {
        Args: { _booking_id: string }
        Returns: string
      }
      membership_name_to_role: {
        Args: { _name: string }
        Returns: Database["public"]["Enums"]["app_role"]
      }
      recompute_member_hours: { Args: { _user_id: string }; Returns: undefined }
      record_business_pricing_snapshot: {
        Args: {
          _business: Database["public"]["Tables"]["businesses"]["Row"]
          _change_type: string
          _effective_from?: string
          _notes?: string
        }
        Returns: undefined
      }
      shares_event_with: {
        Args: { _caller: string; _target: string }
        Returns: boolean
      }
      space_ancestors: {
        Args: { _id: string }
        Returns: {
          id: string
        }[]
      }
      space_descendants: {
        Args: { _id: string }
        Returns: {
          id: string
        }[]
      }
      staff_is_busy: {
        Args: {
          _end: string
          _exclude_event?: string
          _start: string
          _user_id: string
        }
        Returns: boolean
      }
    }
    Enums: {
      app_role:
        | "admin"
        | "member"
        | "non_member"
        | "philanthropic"
        | "entrepreneur"
        | "pianist"
        | "platform_admin"
        | "super_admin"
      application_status:
        | "pending"
        | "approved"
        | "rejected"
        | "waitlisted"
        | "expired"
      billing_type:
        | "membership"
        | "event"
        | "booking"
        | "overage"
        | "other"
        | "refund"
      booking_status:
        | "confirmed"
        | "cancelled"
        | "completed"
        | "pending"
        | "awaiting_payment"
        | "refunded"
      custom_permission_level: "none" | "view" | "manage"
      heard_about_us:
        | "friend"
        | "social_media"
        | "search"
        | "event"
        | "press"
        | "other"
      membership_status: "active" | "pending" | "inactive" | "suspended"
      payment_status: "pending" | "completed" | "failed" | "refunded"
      privacy_mode: "shared" | "partial" | "full"
      space_type: "studio" | "office"
      stripe_order_status: "pending" | "completed" | "failed" | "refunded"
      stripe_subscription_status:
        | "trialing"
        | "active"
        | "canceled"
        | "incomplete"
        | "incomplete_expired"
        | "past_due"
        | "unpaid"
        | "paused"
      thread_kind: "event" | "booking" | "business_announcement" | "support"
      thread_participant_role:
        | "host"
        | "attendee"
        | "admin"
        | "staff"
        | "member"
        | "support"
        | "renter"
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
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
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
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
      app_role: [
        "admin",
        "member",
        "non_member",
        "philanthropic",
        "entrepreneur",
        "pianist",
        "platform_admin",
        "super_admin",
      ],
      application_status: [
        "pending",
        "approved",
        "rejected",
        "waitlisted",
        "expired",
      ],
      billing_type: [
        "membership",
        "event",
        "booking",
        "overage",
        "other",
        "refund",
      ],
      booking_status: [
        "confirmed",
        "cancelled",
        "completed",
        "pending",
        "awaiting_payment",
        "refunded",
      ],
      custom_permission_level: ["none", "view", "manage"],
      heard_about_us: [
        "friend",
        "social_media",
        "search",
        "event",
        "press",
        "other",
      ],
      membership_status: ["active", "pending", "inactive", "suspended"],
      payment_status: ["pending", "completed", "failed", "refunded"],
      privacy_mode: ["shared", "partial", "full"],
      space_type: ["studio", "office"],
      stripe_order_status: ["pending", "completed", "failed", "refunded"],
      stripe_subscription_status: [
        "trialing",
        "active",
        "canceled",
        "incomplete",
        "incomplete_expired",
        "past_due",
        "unpaid",
        "paused",
      ],
      thread_kind: ["event", "booking", "business_announcement", "support"],
      thread_participant_role: [
        "host",
        "attendee",
        "admin",
        "staff",
        "member",
        "support",
        "renter",
      ],
    },
  },
} as const
