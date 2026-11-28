import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import { useStore, usePersistedStore } from '../store'
import { getSafeComplianceFilename, validateComplianceFile } from '../lib/compliance'

const BUCKET = 'compliance-documents'

export function useComplianceDocuments() {
  const queryClient = useQueryClient()
  const { user, role } = useStore()
  const { activeCompany } = usePersistedStore()
  const companyId = activeCompany?.id
  const canManage = ['owner', 'partner'].includes(role)

  const query = useQuery({
    queryKey: ['compliance-documents', companyId],
    enabled: Boolean(companyId && user && canManage),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('compliance_documents')
        .select('*')
        .eq('company_id', companyId)
        .order('due_date', { ascending: true, nullsFirst: false })
        .order('created_at', { ascending: false })
      if (error) throw error
      return data || []
    },
  })

  const uploadMutation = useMutation({
    mutationFn: async ({ file, ...metadata }) => {
      if (!companyId || !user?.id) throw new Error('Sign in and select a company before uploading')
      if (!canManage) throw new Error('Only owners and partners can manage compliance documents')
      const validationError = validateComplianceFile(file)
      if (validationError) throw new Error(validationError)
      if (!metadata.title?.trim()) throw new Error('Enter a document title')
      if (!metadata.document_type) throw new Error('Select a document type')

      const safeName = getSafeComplianceFilename(file.name)
      const uniqueName = globalThis.crypto?.randomUUID
        ? globalThis.crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`
      const filePath = `${companyId}/${uniqueName}-${safeName}`
      const { error: uploadError } = await supabase.storage
        .from(BUCKET)
        .upload(filePath, file, { contentType: file.type, upsert: false })
      if (uploadError) throw uploadError

      const row = {
        company_id: companyId,
        uploaded_by: user.id,
        document_type: metadata.document_type,
        title: metadata.title.trim(),
        authority: metadata.authority?.trim() || null,
        reference_number: metadata.reference_number?.trim() || null,
        issue_date: metadata.issue_date || null,
        due_date: metadata.due_date || null,
        notes: metadata.notes?.trim() || null,
        file_path: filePath,
        file_name: file.name,
        mime_type: file.type,
        file_size: file.size,
      }

      const { error: insertError } = await supabase.from('compliance_documents').insert([row])
      if (insertError) {
        const { error: cleanupError } = await supabase.storage.from(BUCKET).remove([filePath])
        if (cleanupError) {
          throw new Error(`Document record could not be saved (${insertError.message}); uploaded file cleanup also failed (${cleanupError.message})`)
        }
        throw insertError
      }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['compliance-documents', companyId] }),
  })

  const deleteMutation = useMutation({
    mutationFn: async document => {
      if (!canManage) throw new Error('Only owners and partners can delete compliance documents')
      const { data, error } = await supabase
        .from('compliance_documents')
        .delete()
        .eq('id', document.id)
        .eq('company_id', companyId)
        .select('id')
      if (error) throw error
      if (!data?.length) throw new Error('Document was not deleted; check your access and try again')

      const { error: storageError } = await supabase.storage.from(BUCKET).remove([document.file_path])
      if (storageError) {
        throw new Error(`Document record was deleted, but its stored file could not be removed: ${storageError.message}`)
      }
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['compliance-documents', companyId] }),
  })

  const createDownloadUrl = async filePath => {
    if (!canManage) throw new Error('You do not have permission to access compliance documents')
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(filePath, 60)
    if (error) throw error
    if (!data?.signedUrl) throw new Error('Could not create a secure document link')
    return data.signedUrl
  }

  return {
    documents: query.data || [],
    isLoading: query.isLoading,
    error: query.error,
    refetch: query.refetch,
    upload: uploadMutation.mutateAsync,
    isUploading: uploadMutation.isPending,
    remove: deleteMutation.mutateAsync,
    isRemoving: deleteMutation.isPending,
    createDownloadUrl,
    canManage,
  }
}
