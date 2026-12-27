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
    PostgrestVersion: "14.17"
  }
  public: {
    Tables: {
      brand_applications: {
        Row: {
          audience: string[]
          audience_categories: NonNullable<Json>
          brand_description: string
          brand_name: string
          category: string
          commission_agreed_at: string | null
          commission_rate: number
          contact_name: string
          cover_path: string
          created_at: string
          email: string
          id: string
          logo_path: string
          proof_path: string | null
          public_handle: string | null
          social_handle: string | null
          status: string
          updated_at: string
          user_id: string
          website_url: string
        }
        ComputedFields: never
        Insert: {
          audience?: string[]
          audience_categories?: NonNullable<Json>
          brand_description: string
          brand_name: string
          category: string
          commission_agreed_at?: string | null
          commission_rate?: number
          contact_name: string
          cover_path: string
          created_at?: string
          email: string
          id?: string
          logo_path: string
          proof_path?: string | null
          public_handle?: string | null
          social_handle?: string | null
          status?: string
          updated_at?: string
          user_id: string
          website_url: string
        }
        Update: {
          audience?: string[]
          audience_categories?: NonNullable<Json>
          brand_description?: string
          brand_name?: string
          category?: string
          commission_agreed_at?: string | null
          commission_rate?: number
          contact_name?: string
          cover_path?: string
          created_at?: string
          email?: string
          id?: string
          logo_path?: string
          proof_path?: string | null
          public_handle?: string | null
          social_handle?: string | null
          status?: string
          updated_at?: string
          user_id?: string
          website_url?: string
        }
        Relationships: []
      }
      brand_orders: {
        Row: {
          brand_application_id: string
          brand_user_id: string
          created_at: string
          currency: string
          customer_email: string
          customer_name: string
          customer_phone: string
          customer_user_id: string | null
          delivered_at: string | null
          delivery_address: NonNullable<Json>
          destination_pin_code: string
          dispatched_at: string | null
          estimated_delivery_end: string | null
          estimated_delivery_start: string | null
          id: string
          order_number: string
          payment_id: string | null
          payment_order_id: string | null
          payment_provider: string
          payment_status: string
          product_id: string | null
          product_name: string
          quantity: number
          selected_color: string
          selected_size: string
          status: string
          tracking_number: string
          tracking_provider: string
          tracking_url: string
          unit_price: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          brand_application_id: string
          brand_user_id: string
          created_at?: string
          currency?: string
          customer_email: string
          customer_name: string
          customer_phone?: string
          customer_user_id?: string | null
          delivered_at?: string | null
          delivery_address?: NonNullable<Json>
          destination_pin_code: string
          dispatched_at?: string | null
          estimated_delivery_end?: string | null
          estimated_delivery_start?: string | null
          id?: string
          order_number: string
          payment_id?: string | null
          payment_order_id?: string | null
          payment_provider?: string
          payment_status?: string
          product_id?: string | null
          product_name: string
          quantity?: number
          selected_color?: string
          selected_size?: string
          status?: string
          tracking_number?: string
          tracking_provider?: string
          tracking_url?: string
          unit_price: number
          updated_at?: string
        }
        Update: {
          brand_application_id?: string
          brand_user_id?: string
          created_at?: string
          currency?: string
          customer_email?: string
          customer_name?: string
          customer_phone?: string
          customer_user_id?: string | null
          delivered_at?: string | null
          delivery_address?: NonNullable<Json>
          destination_pin_code?: string
          dispatched_at?: string | null
          estimated_delivery_end?: string | null
          estimated_delivery_start?: string | null
          id?: string
          order_number?: string
          payment_id?: string | null
          payment_order_id?: string | null
          payment_provider?: string
          payment_status?: string
          product_id?: string | null
          product_name?: string
          quantity?: number
          selected_color?: string
          selected_size?: string
          status?: string
          tracking_number?: string
          tracking_provider?: string
          tracking_url?: string
          unit_price?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "brand_orders_brand_application_id_fkey"
            columns: ["brand_application_id"]
            isOneToOne: false
            referencedRelation: "brand_applications"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "brand_orders_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "brand_products"
            referencedColumns: ["id"]
          },
        ]
      }
      brand_products: {
        Row: {
          ar_height_mm: number | null
          ar_image_path: string | null
          ar_model_path: string | null
          ar_width_mm: number | null
          audience: string[]
          brand_application_id: string
          brand_approved: boolean
          category: string
          colors: string[]
          created_at: string
          currency: string
          description: string
          id: string
          image_path: string | null
          image_paths: string[]
          in_stock: boolean
          price: number
          product_name: string
          product_url: string | null
          size_chart: Json | null
          sizes: string[]
          source: string
          status: string
          tags: string[]
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          ar_height_mm?: number | null
          ar_image_path?: string | null
          ar_model_path?: string | null
          ar_width_mm?: number | null
          audience: string[]
          brand_application_id: string
          brand_approved?: boolean
          category: string
          colors?: string[]
          created_at?: string
          currency?: string
          description: string
          id?: string
          image_path?: string | null
          image_paths?: string[]
          in_stock?: boolean
          price: number
          product_name: string
          product_url?: string | null
          size_chart?: Json | null
          sizes?: string[]
          source?: string
          status?: string
          tags?: string[]
          updated_at?: string
          user_id: string
        }
        Update: {
          ar_height_mm?: number | null
          ar_image_path?: string | null
          ar_width_mm?: number | null
          audience?: string[]
          brand_application_id?: string
          brand_approved?: boolean
          category?: string
          colors?: string[]
          created_at?: string
          currency?: string
          description?: string
          id?: string
          image_path?: string | null
          image_paths?: string[]
          in_stock?: boolean
          price?: number
          product_name?: string
          product_url?: string | null
          size_chart?: Json | null
          sizes?: string[]
          source?: string
          status?: string
          tags?: string[]
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "brand_products_brand_application_id_fkey"
            columns: ["brand_application_id"]
            isOneToOne: false
            referencedRelation: "brand_applications"
            referencedColumns: ["id"]
          },
        ]
      }
      brand_sale_products: {
        Row: {
          product_id: string
          sale_id: string
        }
        ComputedFields: never
        Insert: {
          product_id: string
          sale_id: string
        }
        Update: {
          product_id?: string
          sale_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "brand_sale_products_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "brand_products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "brand_sale_products_sale_id_fkey"
            columns: ["sale_id"]
            isOneToOne: false
            referencedRelation: "brand_sales"
            referencedColumns: ["id"]
          },
        ]
      }
      brand_sales: {
        Row: {
          brand_application_id: string
          created_at: string
          discount_type: string
          discount_value: number
          ends_at: string
          id: string
          name: string
          product_scope: string
          starts_at: string
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          brand_application_id: string
          created_at?: string
          discount_type: string
          discount_value: number
          ends_at: string
          id?: string
          name: string
          product_scope: string
          starts_at: string
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          brand_application_id?: string
          created_at?: string
          discount_type?: string
          discount_value?: number
          ends_at?: string
          id?: string
          name?: string
          product_scope?: string
          starts_at?: string
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "brand_sales_brand_application_id_fkey"
            columns: ["brand_application_id"]
            isOneToOne: false
            referencedRelation: "brand_applications"
            referencedColumns: ["id"]
          },
        ]
      }
      brand_shipping_profiles: {
        Row: {
          brand_application_id: string
          gstin: string | null
          origin_pin_code: string
          parcel_height_cm: number
          parcel_length_cm: number
          parcel_weight_grams: number
          parcel_width_cm: number
          pickup_address: string
          pickup_contact_name: string
          pickup_phone: string
          processing_days_max: number
          processing_days_min: number
          return_address: string | null
          return_pin_code: string | null
          shipping_note: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          brand_application_id: string
          gstin?: string | null
          origin_pin_code: string
          parcel_height_cm?: number
          parcel_length_cm?: number
          parcel_weight_grams?: number
          parcel_width_cm?: number
          pickup_address?: string
          pickup_contact_name?: string
          pickup_phone?: string
          processing_days_max?: number
          processing_days_min?: number
          return_address?: string | null
          return_pin_code?: string | null
          shipping_note?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          brand_application_id?: string
          gstin?: string | null
          origin_pin_code?: string
          parcel_height_cm?: number
          parcel_length_cm?: number
          parcel_weight_grams?: number
          parcel_width_cm?: number
          pickup_address?: string
          pickup_contact_name?: string
          pickup_phone?: string
          processing_days_max?: number
          processing_days_min?: number
          return_address?: string | null
          return_pin_code?: string | null
          shipping_note?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "brand_shipping_profiles_brand_application_id_fkey"
            columns: ["brand_application_id"]
            isOneToOne: true
            referencedRelation: "brand_applications"
            referencedColumns: ["id"]
          },
        ]
      }
      brand_size_guides: {
        Row: {
          brand_application_id: string
          category: string
          created_at: string
          id: string
          size_chart: NonNullable<Json>
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          brand_application_id: string
          category: string
          created_at?: string
          id?: string
          size_chart: NonNullable<Json>
          updated_at?: string
          user_id: string
        }
        Update: {
          brand_application_id?: string
          category?: string
          created_at?: string
          id?: string
          size_chart?: NonNullable<Json>
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "brand_size_guides_brand_application_id_fkey"
            columns: ["brand_application_id"]
            isOneToOne: false
            referencedRelation: "brand_applications"
            referencedColumns: ["id"]
          },
        ]
      }
      customer_addresses: {
        Row: {
          city: string
          created_at: string
          id: string
          is_default: boolean
          label: string
          landmark: string | null
          line1: string
          line2: string | null
          pin_code: string
          state: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          city: string
          created_at?: string
          id?: string
          is_default?: boolean
          label?: string
          landmark?: string | null
          line1: string
          line2?: string | null
          pin_code: string
          state: string
          updated_at?: string
          user_id: string
        }
        Update: {
          city?: string
          created_at?: string
          id?: string
          is_default?: boolean
          label?: string
          landmark?: string | null
          line1?: string
          line2?: string | null
          pin_code?: string
          state?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      customer_notification_preferences: {
        Row: {
          account_type: string
          created_at: string
          email: string | null
          in_app_enabled: boolean
          push_enabled: boolean
          sale_email_enabled: boolean
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          account_type?: string
          created_at?: string
          email?: string | null
          in_app_enabled?: boolean
          push_enabled?: boolean
          sale_email_enabled?: boolean
          updated_at?: string
          user_id: string
        }
        Update: {
          account_type?: string
          created_at?: string
          email?: string | null
          in_app_enabled?: boolean
          push_enabled?: boolean
          sale_email_enabled?: boolean
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      customer_notifications: {
        Row: {
          body: string
          created_at: string
          data: NonNullable<Json>
          dedupe_key: string
          id: string
          notification_type: string
          read_at: string | null
          title: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          body: string
          created_at?: string
          data?: NonNullable<Json>
          dedupe_key: string
          id?: string
          notification_type: string
          read_at?: string | null
          title: string
          user_id: string
        }
        Update: {
          body?: string
          created_at?: string
          data?: NonNullable<Json>
          dedupe_key?: string
          id?: string
          notification_type?: string
          read_at?: string | null
          title?: string
          user_id?: string
        }
        Relationships: []
      }
      customer_push_subscriptions: {
        Row: {
          auth: string
          created_at: string
          endpoint: string
          id: string
          p256dh: string
          updated_at: string
          user_agent: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          auth: string
          created_at?: string
          endpoint: string
          id?: string
          p256dh: string
          updated_at?: string
          user_agent?: string | null
          user_id: string
        }
        Update: {
          auth?: string
          created_at?: string
          endpoint?: string
          id?: string
          p256dh?: string
          updated_at?: string
          user_agent?: string | null
          user_id?: string
        }
        Relationships: []
      }
      customer_wishlist_items: {
        Row: {
          created_at: string
          id: string
          item_id: string
          item_type: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          item_id: string
          item_type: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          item_id?: string
          item_type?: string
          user_id?: string
        }
        Relationships: []
      }
      dispatch_evidence: {
        Row: {
          ai_report: Json | null
          brand_user_id: string
          created_at: string
          id: string
          order_id: string
          packing_note: string
          photos: NonNullable<Json>
          status: string
          updated_at: string
          video_path: string
        }
        ComputedFields: never
        Insert: {
          ai_report?: Json | null
          brand_user_id: string
          created_at?: string
          id?: string
          order_id: string
          packing_note?: string
          photos?: NonNullable<Json>
          status?: string
          updated_at?: string
          video_path?: string
        }
        Update: {
          ai_report?: Json | null
          brand_user_id?: string
          created_at?: string
          id?: string
          order_id?: string
          packing_note?: string
          photos?: NonNullable<Json>
          status?: string
          updated_at?: string
          video_path?: string
        }
        Relationships: [
          {
            foreignKeyName: "dispatch_evidence_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "brand_orders"
            referencedColumns: ["id"]
          },
        ]
      }
      offfeed_payment_sessions: {
        Row: {
          amount_paise: number
          created_at: string
          currency: string
          customer_email: string
          customer_name: string
          customer_phone: string
          customer_user_id: string | null
          delivery_address: NonNullable<Json>
          destination_pin_code: string
          expires_at: string
          id: string
          items: NonNullable<Json>
          order_ids: string[]
          paid_at: string | null
          razorpay_order_id: string | null
          razorpay_payment_id: string | null
          shipping_amount_paise: number
          shipping_quotes: NonNullable<Json>
          status: string
        }
        ComputedFields: never
        Insert: {
          amount_paise: number
          created_at?: string
          currency?: string
          customer_email: string
          customer_name: string
          customer_phone: string
          customer_user_id?: string | null
          delivery_address: NonNullable<Json>
          destination_pin_code: string
          expires_at?: string
          id?: string
          items: NonNullable<Json>
          order_ids?: string[]
          paid_at?: string | null
          razorpay_order_id?: string | null
          razorpay_payment_id?: string | null
          shipping_amount_paise?: number
          shipping_quotes?: NonNullable<Json>
          status?: string
        }
        Update: {
          amount_paise?: number
          created_at?: string
          currency?: string
          customer_email?: string
          customer_name?: string
          customer_phone?: string
          customer_user_id?: string | null
          delivery_address?: NonNullable<Json>
          destination_pin_code?: string
          expires_at?: string
          id?: string
          items?: NonNullable<Json>
          order_ids?: string[]
          paid_at?: string | null
          razorpay_order_id?: string | null
          razorpay_payment_id?: string | null
          shipping_amount_paise?: number
          shipping_quotes?: NonNullable<Json>
          status?: string
        }
        Relationships: []
      }
      offfeed_shadowfax_shipments: {
        Row: {
          awb_number: string | null
          booking_status: string
          brand_application_id: string
          client_order_id: string
          created_at: string
          current_location: string
          failure_message: string | null
          id: string
          last_event_at: string | null
          order_ids: string[]
          promised_delivery_date: string | null
          session_id: string
          status_code: string
          status_display: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          awb_number?: string | null
          booking_status?: string
          brand_application_id: string
          client_order_id: string
          created_at?: string
          current_location?: string
          failure_message?: string | null
          id?: string
          last_event_at?: string | null
          order_ids?: string[]
          promised_delivery_date?: string | null
          session_id: string
          status_code?: string
          status_display?: string
          updated_at?: string
        }
        Update: {
          awb_number?: string | null
          booking_status?: string
          brand_application_id?: string
          client_order_id?: string
          created_at?: string
          current_location?: string
          failure_message?: string | null
          id?: string
          last_event_at?: string | null
          order_ids?: string[]
          promised_delivery_date?: string | null
          session_id?: string
          status_code?: string
          status_display?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "offfeed_shadowfax_shipments_brand_application_id_fkey"
            columns: ["brand_application_id"]
            isOneToOne: false
            referencedRelation: "brand_applications"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "offfeed_shadowfax_shipments_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "offfeed_payment_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      offfeed_shadowfax_tracking_events: {
        Row: {
          created_at: string
          event_at: string
          event_key: string
          id: string
          location: string
          remarks: string
          shipment_id: string
          status_code: string
          status_display: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          event_at: string
          event_key: string
          id?: string
          location?: string
          remarks?: string
          shipment_id: string
          status_code: string
          status_display?: string
        }
        Update: {
          created_at?: string
          event_at?: string
          event_key?: string
          id?: string
          location?: string
          remarks?: string
          shipment_id?: string
          status_code?: string
          status_display?: string
        }
        Relationships: [
          {
            foreignKeyName: "offfeed_shadowfax_tracking_events_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: false
            referencedRelation: "offfeed_shadowfax_shipments"
            referencedColumns: ["id"]
          },
        ]
      }
      order_returns: {
        Row: {
          brand_response: string
          brand_user_id: string
          commission_amount: number
          commission_decision: string | null
          created_at: string
          customer_details: string
          customer_user_id: string | null
          evidence_url: string
          id: string
          order_id: string
          reason: string
          refund_amount: number
          refund_reference: string
          refund_status: string
          return_tracking_number: string
          return_tracking_provider: string
          return_tracking_url: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          brand_response?: string
          brand_user_id: string
          commission_amount?: number
          commission_decision?: string | null
          created_at?: string
          customer_details?: string
          customer_user_id?: string | null
          evidence_url?: string
          id?: string
          order_id: string
          reason: string
          refund_amount?: number
          refund_reference?: string
          refund_status?: string
          return_tracking_number?: string
          return_tracking_provider?: string
          return_tracking_url?: string
          status?: string
          updated_at?: string
        }
        Update: {
          brand_response?: string
          brand_user_id?: string
          commission_amount?: number
          commission_decision?: string | null
          created_at?: string
          customer_details?: string
          customer_user_id?: string | null
          evidence_url?: string
          id?: string
          order_id?: string
          reason?: string
          refund_amount?: number
          refund_reference?: string
          refund_status?: string
          return_tracking_number?: string
          return_tracking_provider?: string
          return_tracking_url?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "order_returns_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: true
            referencedRelation: "brand_orders"
            referencedColumns: ["id"]
          },
        ]
      }
      return_evidence: {
        Row: {
          ai_report: Json | null
          created_at: string
          customer_user_id: string
          id: string
          notes: string
          order_id: string
          photos: NonNullable<Json>
          return_id: string
          status: string
          trust_score: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          ai_report?: Json | null
          created_at?: string
          customer_user_id: string
          id?: string
          notes?: string
          order_id: string
          photos?: NonNullable<Json>
          return_id: string
          status?: string
          trust_score?: number
          updated_at?: string
        }
        Update: {
          ai_report?: Json | null
          created_at?: string
          customer_user_id?: string
          id?: string
          notes?: string
          order_id?: string
          photos?: NonNullable<Json>
          return_id?: string
          status?: string
          trust_score?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "return_evidence_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "brand_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "return_evidence_return_id_fkey"
            columns: ["return_id"]
            isOneToOne: false
            referencedRelation: "order_returns"
            referencedColumns: ["id"]
          },
        ]
      }
      sale_notification_jobs: {
        Row: {
          attempts: number
          claimed_at: string | null
          created_at: string
          event_type: string
          id: string
          last_error: string | null
          sale_id: string
          scheduled_for: string
          sent_at: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          claimed_at?: string | null
          created_at?: string
          event_type: string
          id?: string
          last_error?: string | null
          sale_id: string
          scheduled_for: string
          sent_at?: string | null
          status?: string
        }
        Update: {
          attempts?: number
          claimed_at?: string | null
          created_at?: string
          event_type?: string
          id?: string
          last_error?: string | null
          sale_id?: string
          scheduled_for?: string
          sent_at?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "sale_notification_jobs_sale_id_fkey"
            columns: ["sale_id"]
            isOneToOne: false
            referencedRelation: "brand_sales"
            referencedColumns: ["id"]
          },
        ]
      }
      spotlight_analytics_events: {
        Row: {
          campaign_id: string
          created_at: string
          event_type: string
          id: string
          product_id: string
          visitor_id: string
        }
        ComputedFields: never
        Insert: {
          campaign_id: string
          created_at?: string
          event_type: string
          id?: string
          product_id: string
          visitor_id: string
        }
        Update: {
          campaign_id?: string
          created_at?: string
          event_type?: string
          id?: string
          product_id?: string
          visitor_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "spotlight_analytics_events_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "spotlight_campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "spotlight_analytics_events_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "brand_products"
            referencedColumns: ["id"]
          },
        ]
      }
      spotlight_campaign_products: {
        Row: {
          campaign_id: string
          position: number
          product_id: string
        }
        ComputedFields: never
        Insert: {
          campaign_id: string
          position?: number
          product_id: string
        }
        Update: {
          campaign_id?: string
          position?: number
          product_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "spotlight_campaign_products_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "spotlight_campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "spotlight_campaign_products_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "brand_products"
            referencedColumns: ["id"]
          },
        ]
      }
      spotlight_campaigns: {
        Row: {
          admin_note: string
          audience: string
          brand_application_id: string
          campaign_price: number
          created_at: string
          duration_days: number
          ends_at: string | null
          id: string
          payment_reference: string | null
          payment_status: string
          scheduled_week: string | null
          starts_at: string | null
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          admin_note?: string
          audience: string
          brand_application_id: string
          campaign_price?: number
          created_at?: string
          duration_days: number
          ends_at?: string | null
          id?: string
          payment_reference?: string | null
          payment_status?: string
          scheduled_week?: string | null
          starts_at?: string | null
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          admin_note?: string
          audience?: string
          brand_application_id?: string
          campaign_price?: number
          created_at?: string
          duration_days?: number
          ends_at?: string | null
          id?: string
          payment_reference?: string | null
          payment_status?: string
          scheduled_week?: string | null
          starts_at?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "spotlight_campaigns_brand_application_id_fkey"
            columns: ["brand_application_id"]
            isOneToOne: false
            referencedRelation: "brand_applications"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      submit_brand_application: {
        Args: { p_application: Json }
        Returns: {
          id: string
          brand_name: string
          status: string
          created_at: string
        }[]
      }
      apply_offfeed_shipping_quote: {
        Args: {
          p_session_id: string
          p_shipping_amount_paise: number
          p_shipping_quotes: Json
        }
        Returns: {
          amount_paise: number
        }[]
      }
      attach_offfeed_razorpay_order: {
        Args: { p_razorpay_order_id: string; p_session_id: string }
        Returns: undefined
      }
      claim_due_sale_notification_jobs: {
        Args: { p_limit?: number }
        Returns: {
          attempts: number
          claimed_at: string | null
          created_at: string
          event_type: string
          id: string
          last_error: string | null
          sale_id: string
          scheduled_for: string
          sent_at: string | null
          status: string
        }[]
        SetofOptions: {
          from: "*"
          to: "sale_notification_jobs"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      complete_offfeed_razorpay_session: {
        Args: {
          p_razorpay_order_id: string
          p_razorpay_payment_id: string
          p_session_id: string
        }
        Returns: {
          brand_name: string
          line_total: number
          newly_created: boolean
          order_id: string
          order_number: string
          product_name: string
          quantity: number
        }[]
      }
      create_offfeed_cod_orders: {
        Args: {
          p_customer_email: string
          p_customer_name: string
          p_customer_phone: string
          p_delivery_address: Json
          p_destination_pin_code: string
          p_items: Json
        }
        Returns: {
          brand_name: string
          line_total: number
          order_id: string
          order_number: string
          product_name: string
          quantity: number
        }[]
      }
      create_spotlight_booking: {
        Args: {
          p_audience: string
          p_duration_days: number
          p_start_week: string
          p_user_id: string
        }
        Returns: string
      }
      offfeed_assert_product_image_owner: {
        Args: { p_path: string; p_user_id: string }
        Returns: undefined
      }
      prepare_offfeed_razorpay_session:
        | {
            Args: {
              p_customer_email: string
              p_customer_name: string
              p_customer_phone: string
              p_delivery_address: Json
              p_destination_pin_code: string
              p_items: Json
            }
            Returns: {
              amount_paise: number
              session_id: string
            }[]
          }
        | {
            Args: {
              p_customer_email: string
              p_customer_name: string
              p_customer_phone: string
              p_customer_user_id: string
              p_delivery_address: Json
              p_destination_pin_code: string
              p_items: Json
            }
            Returns: {
              amount_paise: number
              session_id: string
            }[]
          }
      request_offfeed_return: {
        Args: {
          p_details?: string
          p_evidence_url?: string
          p_order_id: string
          p_reason: string
        }
        Returns: string
      }
      request_offfeed_return_with_evidence: {
        Args: {
          p_details?: string
          p_evidence_url?: string
          p_order_id: string
          p_photo_paths?: Json
          p_reason: string
        }
        Returns: string
      }
      review_offfeed_return: {
        Args: { p_decision: string; p_response?: string; p_return_id: string }
        Returns: undefined
      }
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
